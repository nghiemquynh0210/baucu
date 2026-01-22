
import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../lib/supabaseClient';
import { AN_PHU_LOCATIONS } from '../types';
import { 
  BarChart, 
  Bar, 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  Cell 
} from 'recharts';

/**
 * COMPONENT: Dashboard
 * 
 * Mục đích: Hiển thị tổng quan tiến độ bầu cử toàn phường theo thời gian thực.
 * 
 * Tính năng chính:
 * 1. Progress Bar tổng thể: Hiển thị % cử tri đã đi bầu.
 * 2. Biểu đồ cột: So sánh tiến độ giữa 9 đơn vị bầu cử.
 * 3. Grid KVBP: Trạng thái chi tiết (Heatmap) của 45 khu vực bỏ phiếu.
 * 4. Modal chi tiết: Xem danh sách cử tri (đã bầu/chưa bầu) của từng KVBP.
 * 
 * Data Flow:
 * - Realtime subscription với bảng `voters`.
 * - Tự động tính toán lại số liệu khi có thay đổi từ Client hoặc Database.
 */

// Bảng màu sắc riêng biệt cho từng Đơn vị để biểu đồ sinh động hơn
const UNIT_COLORS = [
  '#3b82f6', // Unit 1 - Blue
  '#8b5cf6', // Unit 2 - Violet
  '#d946ef', // Unit 3 - Fuchsia
  '#f43f5e', // Unit 4 - Rose
  '#f97316', // Unit 5 - Orange
  '#eab308', // Unit 6 - Yellow
  '#10b981', // Unit 7 - Emerald
  '#06b6d4', // Unit 8 - Cyan
  '#6366f1', // Unit 9 - Indigo
];

export const Dashboard: React.FC<{ isLargeText?: boolean }> = ({ isLargeText }) => {
  const [stats, setStats] = useState({ total: 0, voted: 0 });
  const [kvData, setKvData] = useState<any[]>([]);
  const [unitChartData, setUnitChartData] = useState<any[]>([]);
  const [currentTime, setCurrentTime] = useState(new Date());

  // State lưu trữ toàn bộ dữ liệu thô để lọc cho Modal chi tiết
  const [allVoters, setAllVoters] = useState<any[]>([]);
  
  // State quản lý Modal chi tiết KVBP
  const [selectedKvId, setSelectedKvId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    fetchRealtimeStats();

    const channel = supabase
      .channel('dashboard-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'voters' }, () => {
        fetchRealtimeStats();
      })
      .subscribe();

    return () => {
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, []);

  const fetchRealtimeStats = async () => {
    try {
      const { data: votersData, error } = await supabase
        .from('voters')
        .select('id, name, unit_id, area_id, voting_status, cccd, voter_card_number, group_name');

      if (error) throw error;

      if (votersData) {
        setAllVoters(votersData); // Lưu lại để dùng cho Modal

        // 1. Tổng hợp toàn phường
        const totalCount = votersData.length;
        const votedCount = votersData.filter(v => v.voting_status === 'da-bau').length;
        setStats({ total: totalCount, voted: votedCount });

        // 2. Tổng hợp theo Đơn vị
        const units = AN_PHU_LOCATIONS.filter(l => l.type === 'unit');
        const unitStats = units.map(unit => {
          const unitVoters = votersData.filter(v => v.unit_id === unit.id);
          const unitTotal = unitVoters.length;
          const unitVoted = unitVoters.filter(v => v.voting_status === 'da-bau').length;
          const percentage = unitTotal > 0 ? parseFloat(((unitVoted / unitTotal) * 100).toFixed(1)) : 0;
          
          return {
            name: unit.name.replace('Đơn vị số', 'ĐV'),
            full_name: unit.name,
            total: unitTotal,
            voted: unitVoted,
            remain: unitTotal - unitVoted,
            percentage: percentage
          };
        });
        setUnitChartData(unitStats);

        // 3. Tổng hợp theo KVBP
        const areaNodes = AN_PHU_LOCATIONS.filter(l => l.type === 'area');
        const calculatedKV = areaNodes.map(area => {
          const areaVoters = votersData.filter(v => v.area_id === area.id);
          const totalInArea = areaVoters.length;
          const votedInArea = areaVoters.filter(v => v.voting_status === 'da-bau').length;
          return {
            id: area.id,
            name: area.name,
            total: totalInArea,
            voted: votedInArea,
            remain: totalInArea - votedInArea,
            percentage: totalInArea > 0 ? Math.round((votedInArea / totalInArea) * 100) : 0
          };
        });
        setKvData(calculatedKV);
      }
    } catch (err) {
      console.error("Dashboard fetch error (silent):", err);
    }
  };

  const overallPercentage = stats.total > 0 ? ((stats.voted / stats.total) * 100).toFixed(2) : "0.00";

  // Filter Voters for Modal
  const selectedKvVoters = useMemo(() => {
    if (!selectedKvId) return [];
    // Lọc ra danh sách cử tri thuộc KV đang chọn, ưu tiên hiển thị người chưa bầu lên đầu
    return allVoters
      .filter(v => v.area_id === selectedKvId)
      .sort((a, b) => {
         if (a.voting_status === 'da-bau' && b.voting_status !== 'da-bau') return 1;
         if (a.voting_status !== 'da-bau' && b.voting_status === 'da-bau') return -1;
         return a.name.localeCompare(b.name);
      });
  }, [selectedKvId, allVoters]);

  const selectedKvInfo = useMemo(() => {
    if (!selectedKvId) return null;
    return AN_PHU_LOCATIONS.find(l => l.id === selectedKvId);
  }, [selectedKvId]);


  // Custom Tooltip cho biểu đồ
  const CustomTooltip = ({ active, payload }: any) => {
    if (active && payload && payload.length) {
      const data = payload[0].payload;
      return (
        <div className="bg-white p-4 border border-slate-200 shadow-xl rounded-xl z-50">
          <p className="font-black text-slate-900 uppercase mb-2">{data.full_name}</p>
          <p className="text-xs font-bold text-emerald-600">Đã bầu: {data.voted.toLocaleString()}</p>
          <p className="text-xs font-bold text-slate-400">Chưa bầu: {data.remain.toLocaleString()}</p>
          <div className="w-full h-px bg-slate-100 my-2"></div>
          <p className="text-sm font-black text-primary">Tiến độ: {data.percentage}%</p>
        </div>
      );
    }
    return null;
  };

  return (
    <div className="space-y-8 pb-20 overflow-x-hidden animate-in fade-in duration-500 relative">
      {/* HEADER REALTIME */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b-4 border-primary pb-8">
        <div className="space-y-3">
          <div className="flex items-center gap-4">
            <div className="px-5 py-2 bg-admin-red text-white text-[10px] font-black rounded-full shadow-xl flex items-center gap-2 uppercase tracking-widest animate-pulse">
              <span className="w-2 h-2 bg-white rounded-full"></span> Live Data
            </div>
            <h1 className={`font-black text-slate-900 dark:text-white tracking-tighter uppercase leading-none ${isLargeText ? 'text-4xl' : 'text-3xl'}`}>Giám sát An Phú 2026</h1>
          </div>
          <p className="text-slate-600 font-bold text-lg flex items-center gap-2 uppercase tracking-wide">
             Dữ liệu thực tế từ Cơ sở dữ liệu Phường
          </p>
        </div>
        
        <div className="text-right">
           <p className="text-3xl font-black text-slate-800 dark:text-white tabular-nums tracking-tight leading-none">
              {currentTime.toLocaleTimeString('vi-VN')}
           </p>
           <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-1">
              {currentTime.toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' })}
           </p>
        </div>
      </div>

      {/* BIG PROGRESS CARD */}
      <div className="bg-white dark:bg-slate-900 rounded-[2.5rem] p-10 border-2 border-slate-200 shadow-2xl relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row items-center gap-12">
          <div className="flex-1 w-full space-y-6">
            <div className="flex justify-between items-end">
              <div>
                <p className="text-xs font-black text-slate-400 uppercase tracking-[0.3em] mb-2">TIẾN ĐỘ TỔNG THỂ TOÀN PHƯỜNG</p>
                <h2 className={`font-black text-slate-900 dark:text-white tracking-tighter ${isLargeText ? 'text-8xl' : 'text-7xl'} leading-none`}>{overallPercentage}%</h2>
              </div>
              <div className="text-right">
                <p className={`font-black text-emerald-700 uppercase tracking-tight ${isLargeText ? 'text-3xl' : 'text-2xl'}`}>{stats.voted.toLocaleString()} <span className="text-slate-300">/</span> {stats.total.toLocaleString()}</p>
                <p className="text-xs font-black text-slate-400 uppercase tracking-widest">Cử tri đã đi bầu</p>
              </div>
            </div>
            <div className="h-14 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden border-4 border-slate-200 p-1.5 shadow-inner">
              <div className="h-full bg-gradient-to-r from-admin-red via-primary to-emerald-500 rounded-full shadow-lg transition-all duration-1000 ease-out" style={{ width: `${overallPercentage}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* CHART SECTION */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 h-[500px]">
         {/* CHART */}
         <div className="lg:col-span-3 bg-white dark:bg-slate-900 rounded-[2.5rem] p-8 border border-slate-200 shadow-xl flex flex-col">
            <div className="flex justify-between items-center mb-6">
               <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight flex items-center gap-2">
                  <span className="material-symbols-outlined text-primary">bar_chart</span>
                  Tiến độ theo Đơn vị bầu cử (09 Đơn vị)
               </h3>
               <div className="flex gap-4 text-[10px] font-bold uppercase tracking-widest">
                  <div className="flex items-center gap-2"><span className="w-3 h-3 bg-slate-800 rounded-sm opacity-20"></span> Chưa bầu</div>
                  {/* Legend động dựa trên màu đơn vị */}
                  <div className="flex items-center gap-2"><span className="w-3 h-3 bg-gradient-to-r from-blue-500 to-indigo-500 rounded-sm"></span> Màu sắc phân biệt các đơn vị</div>
               </div>
            </div>
            
            <div className="flex-1 w-full">
               <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                     data={unitChartData}
                     margin={{ top: 20, right: 30, left: 20, bottom: 5 }}
                     barSize={40}
                  >
                     <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                     <XAxis 
                        dataKey="name" 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fill: '#64748b', fontSize: 11, fontWeight: 800 }} 
                        dy={10}
                     />
                     <YAxis 
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fill: '#94a3b8', fontSize: 10 }} 
                     />
                     <Tooltip content={<CustomTooltip />} cursor={{ fill: '#f1f5f9' }} />
                     
                     {/* Cột Đã bầu - Sử dụng màu sắc riêng biệt cho từng cột */}
                     <Bar dataKey="voted" stackId="a" radius={[0, 0, 4, 4]} animationDuration={1500}>
                        {unitChartData.map((entry, index) => (
                           <Cell key={`cell-${index}`} fill={UNIT_COLORS[index % UNIT_COLORS.length]} />
                        ))}
                     </Bar>
                     
                     {/* Cột Chưa bầu - Màu xám nhạt */}
                     <Bar dataKey="remain" stackId="a" fill="#e2e8f0" radius={[4, 4, 0, 0]} animationDuration={1500} />
                  </BarChart>
               </ResponsiveContainer>
            </div>
         </div>
      </div>

      {/* KVBP GRID */}
      <div className="space-y-4">
         <div className="flex justify-between items-end px-2">
            <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight flex items-center gap-2">
                <span className="material-symbols-outlined text-primary">grid_view</span>
                Chi tiết 45 Khu vực bỏ phiếu (KVBP)
            </h3>
            <p className="text-[10px] font-bold text-slate-400 uppercase italic">Bấm vào ô để xem danh sách cử tri chi tiết</p>
         </div>
         
         <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-9 gap-4">
            {kvData.map((kv) => (
               <div 
                  key={kv.id} 
                  onClick={() => setSelectedKvId(kv.id)}
                  className="p-4 bg-white dark:bg-slate-900 rounded-2xl border-2 border-slate-100 text-center shadow-sm hover:scale-105 hover:border-primary hover:shadow-lg hover:shadow-primary/20 transition-all group cursor-pointer active:scale-95"
               >
                  <p className="text-[10px] font-black uppercase text-slate-400 group-hover:text-primary transition-colors">{kv.id.replace('kv', 'KV ')}</p>
                  <p className="text-lg font-black text-slate-900 dark:text-white mt-1">{kv.percentage}%</p>
                  <div className="mt-2 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                     <div className={`h-full transition-all duration-1000 ${kv.percentage >= 90 ? 'bg-emerald-500' : kv.percentage >= 70 ? 'bg-primary' : 'bg-admin-red'}`} style={{ width: `${kv.percentage}%` }}></div>
                  </div>
                  <p className="text-[9px] text-slate-300 mt-2 font-medium">Chưa bầu: {kv.remain}</p>
               </div>
            ))}
         </div>
      </div>

      {/* MODAL CHI TIẾT CỬ TRI KVBP */}
      {selectedKvId && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-200">
           <div className="bg-white w-full max-w-4xl h-[85vh] rounded-[2.5rem] shadow-2xl flex flex-col overflow-hidden animate-in zoom-in-95">
              
              {/* Modal Header */}
              <div className="px-8 py-6 bg-slate-50 border-b border-slate-100 flex justify-between items-center shrink-0">
                 <div>
                    <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight">
                       {selectedKvInfo?.name.replace('KVBP', 'Khu vực bỏ phiếu')}
                    </h3>
                    <p className="text-sm font-bold text-slate-500 uppercase tracking-wide mt-1">
                       {selectedKvInfo?.locationDetail}
                    </p>
                 </div>
                 <button onClick={() => setSelectedKvId(null)} className="size-10 rounded-xl bg-white border border-slate-200 text-slate-400 hover:bg-admin-red hover:text-white hover:border-admin-red transition-all flex items-center justify-center">
                    <span className="material-symbols-outlined">close</span>
                 </button>
              </div>

              {/* Stats Summary Bar */}
              <div className="grid grid-cols-3 border-b border-slate-100 divide-x divide-slate-100 bg-white shrink-0">
                 <div className="p-4 text-center">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Tổng cử tri</p>
                    <p className="text-2xl font-black text-slate-900">{selectedKvVoters.length}</p>
                 </div>
                 <div className="p-4 text-center bg-emerald-50/50">
                    <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest">Đã bầu</p>
                    <p className="text-2xl font-black text-emerald-600">
                       {selectedKvVoters.filter(v => v.voting_status === 'da-bau').length}
                    </p>
                 </div>
                 <div className="p-4 text-center bg-red-50/50">
                    <p className="text-[10px] font-black text-red-600 uppercase tracking-widest">Chưa bầu</p>
                    <p className="text-2xl font-black text-red-600">
                       {selectedKvVoters.filter(v => v.voting_status !== 'da-bau').length}
                    </p>
                 </div>
              </div>

              {/* Voter List */}
              <div className="flex-1 overflow-y-auto custom-scrollbar">
                 <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 sticky top-0 z-10 shadow-sm">
                       <tr>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest w-16 text-center">STT</th>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Họ tên & Tổ</th>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">CCCD / Thẻ</th>
                          <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest text-center">Trạng thái</th>
                       </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                       {selectedKvVoters.map((v, idx) => (
                          <tr key={v.id} className={`hover:bg-slate-50 transition-colors ${v.voting_status === 'da-bau' ? 'opacity-60 bg-slate-50/30' : ''}`}>
                             <td className="px-6 py-4 text-center font-bold text-slate-400 text-xs">{idx + 1}</td>
                             <td className="px-6 py-4">
                                <p className="text-sm font-black text-slate-900 uppercase">{v.name}</p>
                                <p className="text-[10px] font-bold text-slate-400 uppercase mt-0.5">{v.group_name}</p>
                             </td>
                             <td className="px-6 py-4">
                                <p className="text-xs font-bold text-slate-600 font-mono">{v.cccd}</p>
                                <p className="text-[10px] font-bold text-primary uppercase mt-0.5">{v.voter_card_number}</p>
                             </td>
                             <td className="px-6 py-4 text-center">
                                {v.voting_status === 'da-bau' ? (
                                   <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-700 text-[10px] font-black uppercase">
                                      <span className="material-symbols-outlined text-sm">check</span> Đã bầu
                                   </span>
                                ) : (
                                   <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-red-100 text-red-700 text-[10px] font-black uppercase animate-pulse">
                                      <span className="material-symbols-outlined text-sm">pending</span> Chưa bầu
                                   </span>
                                )}
                             </td>
                          </tr>
                       ))}
                       {selectedKvVoters.length === 0 && (
                          <tr>
                             <td colSpan={4} className="py-20 text-center font-bold text-slate-400 uppercase">Chưa có dữ liệu cử tri cho khu vực này</td>
                          </tr>
                       )}
                    </tbody>
                 </table>
              </div>
           </div>
        </div>
      )}
    </div>
  );
};
