import React, { useState, useEffect, useMemo } from 'react';
import { Voter, AN_PHU_LOCATIONS, NEIGHBORHOODS, VotingStatus, ResidenceStatus } from '../types';
import { supabase } from '../lib/supabaseClient';

interface VoterListProps {
  onImportClick?: () => void;
  isLargeText: boolean;
  setIsLargeText: (val: boolean) => void;
}

const ITEMS_PER_PAGE = 50;

export const VoterList: React.FC<VoterListProps> = ({ onImportClick, isLargeText, setIsLargeText }) => {
  const [voters, setVoters] = useState<Voter[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  
  // Trạng thái bộ lọc
  const [filterNeighborhood, setFilterNeighborhood] = useState('all');
  const [filterUnit, setFilterUnit] = useState('all');
  const [filterArea, setFilterArea] = useState('all');
  const [filterGroup, setFilterGroup] = useState('');  // Lọc theo Tổ (Dropdown)
  const [filterResidence, setFilterResidence] = useState('all');
  const [filterVoting, setFilterVoting] = useState('all');

  // Trạng thái Modal chỉnh sửa
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingVoter, setEditingVoter] = useState<Voter | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // --- LOGIC: RESET CASCADING FILTERS ---
  // Khi đổi Khu phố -> Reset Đơn vị, KVBP, Tổ
  useEffect(() => {
    setFilterUnit('all');
    setFilterArea('all');
    setFilterGroup('');
  }, [filterNeighborhood]);

  // Khi đổi Đơn vị -> Reset KVBP, Tổ
  useEffect(() => {
    setFilterArea('all');
    setFilterGroup('');
  }, [filterUnit]);

  // Khi đổi KVBP -> Reset Tổ
  useEffect(() => {
    setFilterGroup('');
  }, [filterArea]);

  // --- OPTIONS 1: ĐƠN VỊ (Phụ thuộc Khu phố) ---
  const unitOptions = useMemo(() => {
    if (filterNeighborhood === 'all') {
        return AN_PHU_LOCATIONS.filter(l => l.type === 'unit');
    }
    // Lọc ra các Đơn vị có chứa KVBP thuộc Khu phố đã chọn
    const validUnitIds = new Set(
        AN_PHU_LOCATIONS
            .filter(l => l.type === 'area' && l.neighborhoodId === filterNeighborhood)
            .map(l => l.parentId)
            .filter(id => id !== undefined) as string[]
    );
    return AN_PHU_LOCATIONS.filter(l => l.type === 'unit' && validUnitIds.has(l.id));
  }, [filterNeighborhood]);

  // --- OPTIONS 2: KVBP (Phụ thuộc Đơn vị & Khu phố) ---
  const areaOptions = useMemo(() => {
    return AN_PHU_LOCATIONS.filter(l => {
        if (l.type !== 'area') return false;
        // Nếu đã chọn Đơn vị, chỉ hiện KVBP thuộc Đơn vị đó
        if (filterUnit !== 'all' && l.parentId !== filterUnit) return false;
        // Nếu đã chọn Khu phố, chỉ hiện KVBP thuộc Khu phố đó
        if (filterNeighborhood !== 'all' && l.neighborhoodId !== filterNeighborhood) return false;
        return true;
    });
  }, [filterNeighborhood, filterUnit]);

  // --- OPTIONS 3: TỔ (Phụ thuộc KVBP/Đơn vị/Khu phố) ---
  const groupOptions = useMemo(() => {
    const groups = new Set<string>();

    // Lọc ra các Location (Area) phù hợp với bộ lọc hiện tại
    // Sử dụng areaOptions đã tính toán ở trên để đồng bộ logic
    const targetLocations = areaOptions.filter(loc => {
        if (filterArea !== 'all') return loc.id === filterArea;
        return true; 
    });

    targetLocations.forEach(loc => {
        if (loc.groups) {
            // Chuẩn hóa: "Tổ 1, 2, 3" hoặc "Tổ 4-14" hoặc "Tổ 1, 7, 13 KP4"
            let clean = loc.groups.replace(/Tổ\s*/gi, '').replace(/KP.*$/i, '');
            const parts = clean.split(',').map(s => s.trim());
            
            parts.forEach(p => {
                if (p.includes('-')) {
                    const [start, end] = p.split('-').map(n => parseInt(n));
                    if (!isNaN(start) && !isNaN(end)) {
                        for (let i = start; i <= end; i++) groups.add(`Tổ ${i}`);
                    }
                } else {
                    const num = parseInt(p);
                    if (!isNaN(num)) groups.add(`Tổ ${num}`);
                }
            });
        }
    });
    
    // Sắp xếp theo số thứ tự
    return Array.from(groups).sort((a, b) => {
        const na = parseInt(a.replace('Tổ ', '')) || 0;
        const nb = parseInt(b.replace('Tổ ', '')) || 0;
        return na - nb;
    });
  }, [areaOptions, filterArea]); 

  useEffect(() => {
    fetchVoters();
    const sub = supabase.channel('voter-list-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'voters' }, (payload) => {
        if (payload.eventType === 'UPDATE') {
          setVoters(current => current.map(v => v.id === payload.new.id ? {
            ...v,
            name: payload.new.name,
            dob: payload.new.dob,
            gender: payload.new.gender,
            cccd: payload.new.cccd,
            ethnic: payload.new.ethnic,
            voterCardNumber: payload.new.voter_card_number,
            address: payload.new.address,
            neighborhoodId: payload.new.neighborhood_id,
            unitId: payload.new.unit_id,
            areaId: payload.new.area_id,
            group: payload.new.group_name,
            residenceStatus: payload.new.residence_status,
            votingStatus: payload.new.voting_status
          } : v));
        } else if (payload.eventType === 'INSERT' || payload.eventType === 'DELETE') {
          fetchVoters();
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(sub); };
  }, [filterNeighborhood, filterUnit, filterArea, filterGroup, filterResidence, filterVoting]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterNeighborhood, filterUnit, filterArea, filterGroup, filterResidence, filterVoting]);

  const fetchVoters = async () => {
    setLoading(true);
    let query = supabase.from('voters').select('*');
    
    if (filterNeighborhood !== 'all') query = query.eq('neighborhood_id', filterNeighborhood);
    if (filterUnit !== 'all') query = query.eq('unit_id', filterUnit);
    if (filterArea !== 'all') query = query.eq('area_id', filterArea);
    
    // Lọc Tổ
    if (filterGroup && filterGroup !== '') query = query.eq('group_name', filterGroup);
    
    if (filterResidence !== 'all') query = query.eq('residence_status', filterResidence);
    if (filterVoting !== 'all') query = query.eq('voting_status', filterVoting);

    const { data, error } = await query.order('name', { ascending: true });
    
    if (!error && data) {
      setVoters(data.map(v => ({
        id: v.id, name: v.name, dob: v.dob, gender: v.gender, cccd: v.cccd, ethnic: v.ethnic,
        voterCardNumber: v.voter_card_number, address: v.address, neighborhoodId: v.neighborhood_id,
        unitId: v.unit_id, areaId: v.area_id, group: v.group_name, residenceStatus: v.residence_status,
        votingStatus: v.voting_status, status: 'hop-le'
      })) as any);
    }
    setLoading(false);
  };

  const handleUpdateVotingStatus = async (voterId: string, status: VotingStatus) => {
    setVoters(current => current.map(v => v.id === voterId ? { ...v, votingStatus: status } : v));
    const { error } = await supabase.from('voters').update({ voting_status: status }).eq('id', voterId);
    if (error) {
      console.error('Lỗi điểm danh:', error.message);
      fetchVoters();
    }
  };

  const handleOpenEdit = (voter: Voter) => {
    setEditingVoter({ ...voter });
    setIsEditModalOpen(true);
  };

  const handleSaveEdit = async () => {
    if (!editingVoter) return;
    setIsSaving(true);
    try {
      const { error } = await supabase.from('voters').update({
        name: editingVoter.name,
        dob: editingVoter.dob,
        gender: editingVoter.gender,
        cccd: editingVoter.cccd,
        ethnic: editingVoter.ethnic,
        voter_card_number: editingVoter.voterCardNumber,
        address: editingVoter.address,
        neighborhood_id: editingVoter.neighborhoodId,
        unit_id: editingVoter.unitId,
        area_id: editingVoter.areaId,
        group_name: editingVoter.group,
        residence_status: editingVoter.residenceStatus
      }).eq('id', editingVoter.id);

      if (error) throw error;
      setIsEditModalOpen(false);
      setEditingVoter(null);
    } catch (err: any) {
      alert('Lỗi khi cập nhật: ' + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const filteredVoters = useMemo(() => {
    const search = searchTerm.toLowerCase().trim();
    if (!search) return voters;

    return voters.filter(v => {
      if (v.name.toLowerCase().includes(search)) return true;
      if (v.cccd?.includes(search)) return true;

      const cardNo = v.voterCardNumber || '';
      if (cardNo.toLowerCase().includes(search)) return true;

      if (/^\d+$/.test(search)) {
         const parts = cardNo.split('-');
         if (parts.length > 1) {
            const sttPart = parts[1];
            if (parseInt(sttPart, 10) === parseInt(search, 10)) return true;
         }
      }
      return false;
    });
  }, [voters, searchTerm]);

  const totalPages = Math.ceil(filteredVoters.length / ITEMS_PER_PAGE);
  const paginatedVoters = filteredVoters.slice(
    (currentPage - 1) * ITEMS_PER_PAGE,
    currentPage * ITEMS_PER_PAGE
  );

  const getResidenceBadge = (status: ResidenceStatus) => {
    switch (status) {
      case 'thuong-tru': 
        return (
          <span className="px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-xl text-[10px] font-black uppercase border-2 border-emerald-100 flex items-center justify-center gap-1.5 shadow-sm">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Thường trú
          </span>
        );
      case 'tam-tru': 
        return (
          <span className="px-3 py-1.5 bg-amber-50 text-amber-700 rounded-xl text-[10px] font-black uppercase border-2 border-amber-100 flex items-center justify-center gap-1.5 shadow-sm">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse"></span> Tạm trú
          </span>
        );
      default: 
        return <span className="px-3 py-1.5 bg-slate-50 text-slate-400 rounded-xl text-[10px] font-black uppercase border border-slate-100">{status || 'Khác'}</span>;
    }
  };

  return (
    <div className="space-y-8 pb-40 animate-in fade-in duration-500">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6 border-b-4 border-primary pb-6">
        <div className="space-y-1">
          <h1 className="text-4xl font-[1000] text-slate-900 dark:text-white uppercase tracking-tighter leading-none">Danh sách cử tri</h1>
          <div className="flex items-center gap-2 text-slate-500 font-bold uppercase tracking-[0.1em] text-[10px]">
            <span className="material-symbols-outlined text-primary text-base font-black">verified_user</span>
            TRÌNH QUẢN LÝ ĐỊA DANH ĐỒNG BỘ 45 KVBP
          </div>
        </div>
        <div className="flex gap-3">
           <button onClick={() => setIsLargeText(!isLargeText)} className="flex items-center gap-2 px-5 py-3 bg-white border-2 border-slate-200 rounded-2xl font-black text-[10px] uppercase tracking-widest text-slate-600 hover:bg-slate-50 transition-all shadow-sm">
             <span className="material-symbols-outlined text-lg">text_increase</span>
             Phóng to
           </button>
           <button onClick={onImportClick} className="flex items-center gap-2 px-6 py-3 bg-primary text-white rounded-2xl font-black text-[10px] uppercase tracking-widest shadow-xl shadow-primary/30 hover:scale-[1.02] active:scale-95 transition-all">
             <span className="material-symbols-outlined text-lg">upload_file</span>
             Nhập dữ liệu
           </button>
        </div>
      </div>

      {/* Filter & Search */}
      <div className="bg-white dark:bg-slate-900 p-8 rounded-[2.5rem] border-2 border-slate-100 shadow-2xl space-y-8">
        <div className="flex flex-col lg:flex-row gap-6">
          <div className="flex-1 space-y-2">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest ml-1">Tra cứu thông minh (Tên / CCCD / Số thẻ: VD gõ "1" tìm "00001")</label>
            <div className="relative">
               <span className="material-symbols-outlined absolute left-4 top-1/2 -translate-y-1/2 text-slate-400">search</span>
               <input 
                  type="text" 
                  placeholder="Nhập tên, số CCCD hoặc Số thẻ cử tri..." 
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full h-16 pl-12 pr-4 bg-slate-50 border-none rounded-2xl text-lg font-bold outline-none focus:ring-4 focus:ring-primary/10 transition-all shadow-inner"
               />
            </div>
          </div>
        </div>

        {/* Filters Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <select value={filterNeighborhood} onChange={e => setFilterNeighborhood(e.target.value)} className="h-12 px-4 bg-slate-50 border-none rounded-xl text-[11px] font-black uppercase cursor-pointer focus:ring-2 focus:ring-primary/10 outline-none">
            <option value="all">Tất cả khu phố</option>
            {NEIGHBORHOODS.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
          </select>

          {/* Unit Filter - Dependent on Neighborhood */}
          <select value={filterUnit} onChange={e => setFilterUnit(e.target.value)} className="h-12 px-4 bg-slate-50 border-none rounded-xl text-[11px] font-black uppercase cursor-pointer focus:ring-2 focus:ring-primary/10 outline-none">
            <option value="all">
                {filterNeighborhood !== 'all' ? `Đơn vị thuộc ${NEIGHBORHOODS.find(n => n.id === filterNeighborhood)?.name}` : 'Tất cả Đơn vị'}
            </option>
            {unitOptions.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>

          {/* Area Filter - Dependent on Unit and Neighborhood */}
          <select value={filterArea} onChange={e => setFilterArea(e.target.value)} className="h-12 px-4 bg-slate-50 border-none rounded-xl text-[11px] font-black uppercase cursor-pointer focus:ring-2 focus:ring-primary/10 outline-none">
            <option value="all">
                {filterUnit !== 'all' ? `KVBP thuộc ${AN_PHU_LOCATIONS.find(u => u.id === filterUnit)?.name.replace('Đơn vị số', 'ĐV')}` : 'Tất cả KVBP'}
            </option>
            {areaOptions.map(a => <option key={a.id} value={a.id}>{a.name} ({a.id.toUpperCase()})</option>)}
          </select>

          {/* Group Filter - Dependent on Area/Unit/Neighborhood */}
          <select value={filterGroup} onChange={e => setFilterGroup(e.target.value)} className="h-12 px-4 bg-slate-50 border-none rounded-xl text-[11px] font-black uppercase cursor-pointer focus:ring-2 focus:ring-primary/10 outline-none">
            <option value="">
                {filterArea !== 'all' ? `Tổ thuộc ${filterArea.toUpperCase()}` : 'Tất cả Tổ'}
            </option>
            {groupOptions.map(g => <option key={g} value={g}>{g}</option>)}
          </select>

          <select value={filterResidence} onChange={e => setFilterResidence(e.target.value)} className="h-12 px-4 bg-slate-50 border-none rounded-xl text-[11px] font-black uppercase cursor-pointer focus:ring-2 focus:ring-primary/10 outline-none">
            <option value="all">Tất cả cư trú</option>
            <option value="thuong-tru">Thường trú</option>
            <option value="tam-tru">Tạm trú</option>
          </select>

          <select value={filterVoting} onChange={e => setFilterVoting(e.target.value)} className="h-12 px-4 bg-slate-50 border-none rounded-xl text-[11px] font-black uppercase cursor-pointer focus:ring-2 focus:ring-primary/10 outline-none">
            <option value="all">Điểm danh</option>
            <option value="da-bau">Đã bầu</option>
            <option value="chua-bau">Chưa bầu</option>
          </select>
        </div>
      </div>

      {/* Table */}
      <div className="bg-white dark:bg-slate-900 rounded-[3rem] border-2 border-slate-100 overflow-hidden shadow-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[1300px]">
            <thead>
              <tr className="bg-slate-900 text-white text-[10px] font-black uppercase tracking-[0.2em]">
                <th className="px-6 py-6 w-16 text-center border-r border-slate-800">STT</th>
                <th className="px-6 py-6 min-w-[250px]">Họ tên & Ngày sinh</th>
                <th className="px-6 py-6 min-w-[220px]">Định danh & Số thẻ</th>
                <th className="px-6 py-6 text-center">Dân tộc</th>
                <th className="px-6 py-6 min-w-[300px]">Địa chỉ cư trú sạch</th>
                <th className="px-6 py-6 text-center">Tổ / Khu phố</th>
                <th className="px-6 py-6 text-center min-w-[150px]">Đơn vị / KVBP</th>
                <th className="px-6 py-6 text-center">Cư trú</th>
                <th className="px-6 py-6 text-center">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={9} className="py-32 text-center animate-pulse font-black text-slate-400 uppercase text-xs">Đang đồng bộ dữ liệu chuẩn hóa...</td></tr>
              ) : paginatedVoters.length === 0 ? (
                <tr><td colSpan={9} className="py-20 text-center font-bold text-slate-300 uppercase">Không tìm thấy cử tri phù hợp...</td></tr>
              ) : paginatedVoters.map((v, i) => {
                const globalIndex = (currentPage - 1) * ITEMS_PER_PAGE + i + 1;
                const neighborhood = NEIGHBORHOODS.find(n => n.id === v.neighborhoodId)?.name;
                const unit = AN_PHU_LOCATIONS.find(u => u.id === v.unitId)?.name;

                return (
                  <tr key={v.id} className="group hover:bg-slate-50/80 transition-all">
                    <td className="px-6 py-8 text-center font-bold text-slate-400 border-r border-slate-50">{globalIndex}</td>
                    <td className="px-6 py-8">
                      <p className="font-[1000] text-slate-900 uppercase leading-none tracking-tight text-base mb-1.5">{v.name}</p>
                      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{v.dob} • {v.gender}</p>
                    </td>
                    <td className="px-6 py-8">
                       <div className="space-y-1.5">
                          <p className="text-[11px] font-black text-slate-600 tracking-widest flex items-center gap-2">
                             <span className="material-symbols-outlined text-[14px]">id_card</span> {v.cccd}
                          </p>
                          <div className="flex items-center gap-2">
                             <span className="px-2 py-0.5 bg-primary/10 text-primary rounded text-[9px] font-[1000] uppercase tracking-tighter">SỐ THẺ:</span>
                             <p className="text-[11px] font-[1000] text-primary uppercase tracking-widest">
                               {v.voterCardNumber}
                             </p>
                          </div>
                       </div>
                    </td>
                    <td className="px-6 py-8 text-center">
                       <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-lg text-[10px] font-black uppercase tracking-widest border border-slate-200">
                          {v.ethnic || 'Kinh'}
                       </span>
                    </td>
                    <td className="px-6 py-8">
                      <p className="text-[13px] font-[1000] text-slate-700 leading-tight max-w-[280px] uppercase tracking-tighter">{v.address}</p>
                    </td>
                    <td className="px-6 py-8 text-center">
                       <div className="flex flex-col items-center gap-2">
                          <p className="text-[13px] font-[1000] text-slate-900 uppercase leading-none tracking-tighter">
                             {v.group?.toUpperCase().startsWith('TỔ') ? v.group : `TỔ ${v.group}`}
                          </p>
                          <span className="inline-block px-3 py-1 bg-blue-50 text-blue-700 rounded-lg text-[9px] font-black uppercase tracking-wider border border-blue-100">
                            {neighborhood}
                          </span>
                       </div>
                    </td>
                    <td className="px-6 py-8 text-center">
                       <div className="flex flex-col items-center gap-2 min-w-[130px]">
                          <span className="whitespace-nowrap inline-block px-4 py-2 bg-slate-900 text-white rounded-xl text-[10px] font-black uppercase tracking-widest shadow-lg border border-white/10 leading-none">
                            {unit?.replace('Đơn vị số', 'ĐV')}
                          </span>
                          <span className="text-[10px] font-[1000] text-primary uppercase tracking-tighter whitespace-nowrap">
                            {v.areaId?.toUpperCase().replace('KV', 'KVBP ')}
                          </span>
                       </div>
                    </td>
                    <td className="px-6 py-8 text-center">
                      {getResidenceBadge(v.residenceStatus)}
                    </td>
                    <td className="px-6 py-8 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                         <button 
                            onClick={() => handleUpdateVotingStatus(v.id, 'da-bau')}
                            className={`size-11 rounded-xl flex items-center justify-center transition-all border-2 shadow-sm ${
                              v.votingStatus === 'da-bau' 
                              ? 'bg-emerald-500 border-emerald-400 text-white shadow-emerald-500/30' 
                              : 'bg-white border-slate-100 text-slate-200 hover:border-emerald-200 hover:text-emerald-500'
                            }`}
                            title="Điểm danh đã bầu"
                         >
                            <span className="material-symbols-outlined font-black text-xl">how_to_reg</span>
                         </button>
                         <button 
                            onClick={() => handleOpenEdit(v)}
                            className="size-11 rounded-xl border-2 border-slate-100 bg-white text-slate-400 flex items-center justify-center hover:bg-primary hover:text-white hover:border-primary transition-all"
                            title="Sửa thông tin"
                         >
                            <span className="material-symbols-outlined text-xl">edit</span>
                         </button>
                         <button 
                            onClick={() => handleUpdateVotingStatus(v.id, 'chua-bau')}
                            className="size-11 rounded-xl border-2 border-slate-100 bg-white text-slate-300 flex items-center justify-center hover:bg-slate-50 hover:text-slate-500 transition-all"
                            title="Hoàn tác điểm danh"
                         >
                            <span className="material-symbols-outlined text-lg">replay</span>
                         </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-10 py-8 bg-slate-50 border-t-2 border-slate-100 flex flex-col md:flex-row justify-between items-center gap-6">
           <p className="text-xs font-black text-slate-400 uppercase tracking-widest">
             Hiển thị {(currentPage - 1) * ITEMS_PER_PAGE + 1} - {Math.min(currentPage * ITEMS_PER_PAGE, filteredVoters.length)} 
             <span className="mx-2 text-slate-300">/</span> 
             Tổng số {filteredVoters.length.toLocaleString()} cử tri
           </p>

           <div className="flex items-center gap-2">
              <button 
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className="size-11 rounded-xl bg-white border-2 border-slate-200 text-slate-400 flex items-center justify-center hover:text-primary transition-all disabled:opacity-30"
              >
                <span className="material-symbols-outlined">chevron_left</span>
              </button>
              <div className="flex items-center gap-1.5 mx-2">
                {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                  let pageNum = totalPages <= 5 || currentPage <= 3 ? i + 1 : currentPage >= totalPages - 2 ? totalPages - 4 + i : currentPage - 2 + i;
                  return (
                    <button key={pageNum} onClick={() => setCurrentPage(pageNum)}
                      className={`size-11 rounded-xl font-black text-xs transition-all ${currentPage === pageNum ? 'bg-primary text-white shadow-lg scale-110' : 'bg-white text-slate-400 border-2 border-slate-100'}`}
                    >
                      {pageNum}
                    </button>
                  );
                })}
              </div>
              <button 
                onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                disabled={currentPage === totalPages}
                className="size-11 rounded-xl bg-white border-2 border-slate-200 text-slate-400 flex items-center justify-center hover:text-primary transition-all disabled:opacity-30"
              >
                <span className="material-symbols-outlined">chevron_right</span>
              </button>
           </div>
        </div>
      </div>

      {/* Edit Modal */}
      {isEditModalOpen && editingVoter && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-slate-900/80 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white dark:bg-slate-900 w-full max-w-3xl rounded-[2.5rem] shadow-2xl border-4 border-primary overflow-hidden flex flex-col animate-in zoom-in-95">
             <div className="px-8 py-6 bg-slate-900 text-white flex justify-between items-center">
                <div className="flex items-center gap-4">
                   <div className="size-12 bg-primary rounded-xl flex items-center justify-center">
                      <span className="material-symbols-outlined text-3xl">person_edit</span>
                   </div>
                   <div>
                      <h2 className="text-xl font-black uppercase tracking-tight leading-none">Chỉnh sửa thông tin cử tri</h2>
                      <p className="text-[10px] font-black text-primary uppercase tracking-widest mt-1">ID: {editingVoter.id.substring(0, 8)}...</p>
                   </div>
                </div>
                <button onClick={() => setIsEditModalOpen(false)} className="size-10 rounded-xl bg-white/10 flex items-center justify-center hover:bg-admin-red transition-all">
                   <span className="material-symbols-outlined text-2xl">close</span>
                </button>
             </div>

             <div className="p-10 flex-1 overflow-y-auto custom-scrollbar space-y-8">
                {/* Personal Info */}
                <div className="space-y-4">
                   <h3 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em] border-l-4 border-primary pl-3">Thông tin cá nhân</h3>
                   <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-1.5">
                         <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Họ và tên</label>
                         <input 
                            type="text" 
                            value={editingVoter.name}
                            onChange={e => setEditingVoter({...editingVoter, name: e.target.value.toUpperCase()})}
                            className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-black uppercase outline-none focus:border-primary"
                         />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Ngày sinh</label>
                            <input 
                               type="text" 
                               value={editingVoter.dob}
                               onChange={e => setEditingVoter({...editingVoter, dob: e.target.value})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
                               placeholder="DD/MM/YYYY"
                            />
                         </div>
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Giới tính</label>
                            <select 
                               value={editingVoter.gender}
                               onChange={e => setEditingVoter({...editingVoter, gender: e.target.value as any})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
                            >
                               <option value="Nam">Nam</option>
                               <option value="Nữ">Nữ</option>
                            </select>
                         </div>
                      </div>
                   </div>
                </div>

                {/* Identification */}
                <div className="space-y-4">
                   <h3 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em] border-l-4 border-primary pl-3">Định danh & Thẻ cử tri</h3>
                   <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      <div className="space-y-1.5">
                         <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Số CCCD (12 số)</label>
                         <input 
                            type="text" 
                            value={editingVoter.cccd}
                            onChange={e => setEditingVoter({...editingVoter, cccd: e.target.value})}
                            className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-black outline-none focus:border-primary"
                         />
                      </div>
                      <div className="space-y-1.5">
                         <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Số thẻ cử tri</label>
                         <input 
                            type="text" 
                            value={editingVoter.voterCardNumber}
                            onChange={e => setEditingVoter({...editingVoter, voterCardNumber: e.target.value})}
                            className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-black outline-none focus:border-primary"
                         />
                      </div>
                      <div className="space-y-1.5">
                         <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Dân tộc</label>
                         <input 
                            type="text" 
                            value={editingVoter.ethnic || 'Kinh'}
                            onChange={e => setEditingVoter({...editingVoter, ethnic: e.target.value})}
                            className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
                         />
                      </div>
                   </div>
                </div>

                {/* Address & Scope */}
                <div className="space-y-4">
                   <h3 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em] border-l-4 border-primary pl-3">Địa bàn cư trú & Bỏ phiếu</h3>
                   <div className="space-y-4">
                      <div className="space-y-1.5">
                         <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Địa chỉ (Thường trú/Tạm trú)</label>
                         <input 
                            type="text" 
                            value={editingVoter.address}
                            onChange={e => setEditingVoter({...editingVoter, address: e.target.value.toUpperCase()})}
                            className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold uppercase outline-none focus:border-primary"
                         />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Khu phố</label>
                            <select 
                               value={editingVoter.neighborhoodId}
                               onChange={e => setEditingVoter({...editingVoter, neighborhoodId: e.target.value})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
                            >
                               {NEIGHBORHOODS.map(n => <option key={n.id} value={n.id}>{n.name.toUpperCase()}</option>)}
                            </select>
                         </div>
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Đơn vị bầu cử</label>
                            <select 
                               value={editingVoter.unitId}
                               onChange={e => setEditingVoter({...editingVoter, unitId: e.target.value})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
                            >
                               {AN_PHU_LOCATIONS.filter(l => l.type === 'unit').map(u => <option key={u.id} value={u.id}>{u.name.toUpperCase()}</option>)}
                            </select>
                         </div>
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">KVBP (Khu vực bỏ phiếu)</label>
                            <select 
                               value={editingVoter.areaId}
                               onChange={e => setEditingVoter({...editingVoter, areaId: e.target.value})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-bold outline-none focus:border-primary"
                            >
                               {AN_PHU_LOCATIONS.filter(l => l.type === 'area').map(a => <option key={a.id} value={a.id}>{a.name.toUpperCase()} ({a.id.toUpperCase()})</option>)}
                            </select>
                         </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Tổ dân phố</label>
                            <input 
                               type="text" 
                               value={editingVoter.group}
                               onChange={e => setEditingVoter({...editingVoter, group: e.target.value.toUpperCase()})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-black outline-none focus:border-primary"
                            />
                         </div>
                         <div className="space-y-1.5">
                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest ml-1">Trạng thái cư trú</label>
                            <select 
                               value={editingVoter.residenceStatus}
                               onChange={e => setEditingVoter({...editingVoter, residenceStatus: e.target.value as any})}
                               className="w-full h-12 px-4 bg-slate-50 border-2 border-slate-100 rounded-xl text-sm font-black outline-none focus:border-primary"
                            >
                               <option value="thuong-tru">Thường trú</option>
                               <option value="tam-tru">Tạm trú</option>
                               <option value="tam-vang">Tạm vắng</option>
                            </select>
                         </div>
                      </div>
                   </div>
                </div>
             </div>

             <div className="px-10 py-8 bg-slate-50 border-t-2 border-slate-100 flex justify-end gap-4">
                <button 
                   onClick={() => setIsEditModalOpen(false)}
                   className="px-8 py-4 border-2 border-slate-200 rounded-2xl font-black text-xs uppercase tracking-widest text-slate-400 hover:bg-white transition-all"
                >Hủy bỏ</button>
                <button 
                   onClick={handleSaveEdit}
                   disabled={isSaving}
                   className="px-12 py-4 bg-primary text-white rounded-2xl font-black text-xs uppercase tracking-widest shadow-xl shadow-primary/30 hover:scale-[1.02] active:scale-95 transition-all flex items-center gap-3 disabled:opacity-50"
                >
                   {isSaving ? <span className="material-symbols-outlined animate-spin">sync</span> : <span className="material-symbols-outlined">save</span>}
                   Lưu thay đổi
                </button>
             </div>
          </div>
        </div>
      )}
    </div>
  );
};