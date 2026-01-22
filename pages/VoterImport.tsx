import React, { useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import { AN_PHU_LOCATIONS } from '../types';

interface VoterImportProps {
  onBack: () => void;
  isLargeText?: boolean;
}

interface ParsedVoter {
  name: string;
  dob: string;
  gender: string;
  cccd: string;
  ethnic: string;
  voter_card_number: string;
  address: string;
  group_name: string;
  neighborhood_id: string;
  unit_id: string;
  area_id: string;
  voting_status: string;
  residence_status: string;
}

interface FailedRecord {
  lineIndex: number;
  rawContent: string;
  reason: string;
  suggestion: string;
  canForceAdd?: boolean;
  parsedData?: ParsedVoter;
}

interface ImportResult {
  totalProcessed: number;
  successCount: number;
  failedRecords: FailedRecord[];
}

export const VoterImport: React.FC<VoterImportProps> = ({ onBack, isLargeText }) => {
  const [rawData, setRawData] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [importLogs, setImportLogs] = useState<{msg: string, type: 'info' | 'error' | 'success'}[]>([]);
  const [result, setResult] = useState<ImportResult | null>(null);

  const addLog = (msg: string, type: 'info' | 'error' | 'success' = 'info') => {
    setImportLogs(prev => [{ msg, type }, ...prev].slice(0, 100));
  };

  // CHUẨN HÓA: Truy xuất Đơn vị từ bộ Master Data dựa trên KVBP
  const getUnitIdFromAreaId = (areaId: string): string => {
    const found = AN_PHU_LOCATIONS.find(l => l.id.toLowerCase() === areaId.toLowerCase());
    return found?.parentId || 'unit_1'; // Mặc định unit_1 nếu không tìm thấy
  };

  // CHUẨN HÓA: Truy xuất Khu phố từ bộ Master Data
  const getNeighborhoodIdFromAreaId = (areaId: string): string => {
    const found = AN_PHU_LOCATIONS.find(l => l.id.toLowerCase() === areaId.toLowerCase());
    return found?.neighborhoodId || 'kp_1a'; // Mặc định kp_1a
  };

  const handleClearData = async () => {
    if (!window.confirm('CẢNH BÁO: Xóa toàn bộ dữ liệu cử tri hiện tại?')) return;
    setIsProcessing(true);
    try {
      const { error } = await supabase.from('voters').delete().neq('id', '00000000-0000-0000-0000-000000000000');
      if (error) throw error;
      addLog('Hệ thống đã được làm sạch hoàn toàn.', 'success');
      setResult(null);
    } catch (err: any) {
      addLog('Lỗi xóa: ' + err.message, 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  // Hàm xử lý riêng cho việc thêm bản ghi bị lỗi (Force Add)
  const handleForceAdd = async (record: FailedRecord) => {
    if (!record.parsedData) return;
    
    try {
      const { error } = await supabase.from('voters').upsert([record.parsedData], { onConflict: 'cccd' });
      if (error) throw error;

      // Cập nhật lại UI sau khi thêm thành công
      setResult(prev => {
        if (!prev) return null;
        return {
          ...prev,
          successCount: prev.successCount + 1,
          failedRecords: prev.failedRecords.filter(r => r.lineIndex !== record.lineIndex)
        };
      });
      addLog(`Đã thêm thủ công cử tri: ${record.parsedData.name}`, 'success');
    } catch (err: any) {
      alert('Lỗi khi thêm: ' + err.message);
    }
  };

  const handleImport = async () => {
    if (!rawData.trim()) return;
    setIsProcessing(true);
    setResult(null);
    setImportLogs([]);
    addLog('Bắt đầu quy trình bóc tách dữ liệu chuẩn hóa...', 'info');

    try {
      const lines = rawData.trim().split('\n');
      const votersMap = new Map<string, ParsedVoter>();
      const failedList: FailedRecord[] = [];
      let processedCount = 0;

      lines.forEach((line, index) => {
        const trimmedLine = line.trim();
        if (!trimmedLine) return; // Skip empty lines
        
        // Skip header lines likely containing keywords
        if (trimmedLine.includes('DANH SÁCH CỬ TRI') || (trimmedLine.includes('Họ và tên') && trimmedLine.includes('Ngày sinh'))) {
            return;
        }

        processedCount++;

        // --- BÓC TÁCH DỮ LIỆU ---
        // Cấu trúc mong đợi: 
        // STT | Họ tên | Ngày sinh | Nam/Nữ | CCCD | Dân tộc | Cư trú | Địa chỉ | KV | Tổ | Khu phố
        
        // 1. Tìm CCCD (Chuỗi 9-12 số) - Điểm neo quan trọng
        const cccdMatch = trimmedLine.match(/\b\d{9,12}\b/);
        
        if (!cccdMatch) {
            failedList.push({
                lineIndex: index + 1,
                rawContent: trimmedLine,
                reason: 'Thiếu số CCCD/Định danh hoặc sai định dạng.',
                suggestion: 'Kiểm tra cột CCCD, phải là chuỗi 9-12 chữ số liên tiếp.',
                canForceAdd: false
            });
            return;
        }

        const cccd = cccdMatch[0];
        const cccdIndex = trimmedLine.indexOf(cccd);

        // Chuẩn bị dữ liệu trước CCCD để tìm Tên và Ngày sinh
        const preCccdText = trimmedLine.substring(0, cccdIndex).trim();

        // 2. Tìm Ngày sinh (DD/MM/YYYY) hoặc NĂM SINH (YYYY)
        // Cải thiện regex để bắt cả d/m/yyyy hoặc dd/mm/yyyy hoặc . -
        let dob = '';
        let dobIndex = -1;
        
        const fullDateMatch = preCccdText.match(/\b\d{1,2}[\/\-\.]\d{1,2}[\/\-\.]\d{4}\b/);
        
        if (fullDateMatch) {
            dob = fullDateMatch[0];
            dobIndex = preCccdText.indexOf(dob);
        } else {
            // Nếu không có ngày đầy đủ, tìm năm sinh (19xx hoặc 20xx)
            const yearMatch = preCccdText.match(/\b(19[2-9]\d|200\d)\b/);
            if (yearMatch) {
                dob = yearMatch[0]; // Chỉ lấy năm
                dobIndex = preCccdText.indexOf(dob);
            }
        }

        // 3. Trích xuất HỌ TÊN (Trước ngày sinh hoặc trước Giới tính nếu không có ngày sinh)
        let name = '';
        let gender = 'Nam';

        if (dob && dobIndex > -1) {
            // Có ngày sinh: Tên nằm trước ngày sinh
            const preDobText = preCccdText.substring(0, dobIndex).trim();
            // Remove leading numbers (STT) and dots
            name = preDobText.replace(/^[\d\.\s]+/, '').trim().toUpperCase();

            // Giới tính nằm giữa DOB và CCCD
            const genderSection = preCccdText.substring(dobIndex + dob.length).trim().toUpperCase();
            if (genderSection.includes('NỮ') || genderSection.includes('NU') || genderSection.includes('X')) {
                gender = 'Nữ';
            }
        } else {
            // Không có ngày sinh: Tên nằm trước Giới tính hoặc trước CCCD
            // Thử tìm giới tính ở cuối đoạn preCccdText
            const genderMatch = preCccdText.match(/(\s)(NAM|NỮ|NU|X)(\s|$)/i);
            if (genderMatch) {
                name = preCccdText.substring(0, genderMatch.index).replace(/^[\d\.\s]+/, '').trim().toUpperCase();
                const gStr = genderMatch[0].toUpperCase();
                if (gStr.includes('NỮ') || gStr.includes('NU') || gStr.includes('X')) gender = 'Nữ';
            } else {
                // Fallback: Lấy toàn bộ làm tên
                name = preCccdText.replace(/^[\d\.\s]+/, '').trim().toUpperCase();
            }
        }

        if (name.length < 2) {
             failedList.push({
                lineIndex: index + 1,
                rawContent: trimmedLine,
                reason: 'Không xác định được Họ và Tên.',
                suggestion: 'Kiểm tra cột Họ tên nằm trước cột Ngày sinh/CCCD.',
                canForceAdd: false
            });
            return;
        }

        // 5. Phần còn lại sau CCCD: Dân tộc | Cư trú | Địa chỉ | KV | Tổ | KP
        const postCccdText = trimmedLine.substring(cccdIndex + cccd.length).trim();
        
        // Tìm từ khóa Cư trú
        let residenceStatus = 'thuong-tru';
        let resIndex = -1;
        let resKwLength = 0;

        // Ưu tiên tìm "Tạm trú" trước vì "Thường trú" là mặc định
        if (postCccdText.toLowerCase().includes('tạm trú')) {
            resIndex = postCccdText.toLowerCase().indexOf('tạm trú');
            residenceStatus = 'tam-tru';
            resKwLength = 'Tạm trú'.length;
        } else if (postCccdText.toLowerCase().includes('thường trú')) {
            resIndex = postCccdText.toLowerCase().indexOf('thường trú');
            residenceStatus = 'thuong-tru';
            resKwLength = 'Thường trú'.length;
        }

        // Dân tộc (Trước từ khóa Cư trú)
        let ethnic = 'Kinh';
        let addressStartIndex = 0;
        
        if (resIndex !== -1) {
            const ethnicPart = postCccdText.substring(0, resIndex).trim();
            if (ethnicPart) ethnic = ethnicPart.replace(/[^a-zA-ZÀ-ỹ\s]/g, ''); // Clean special chars
            addressStartIndex = resIndex + resKwLength;
        } else {
            // Fallback: Lấy từ đầu tiên sau CCCD làm dân tộc
            const spaceIdx = postCccdText.indexOf(' ');
            if (spaceIdx > -1) {
                ethnic = postCccdText.substring(0, spaceIdx);
                addressStartIndex = spaceIdx;
            }
        }

        // Xử lý phần còn lại: Địa chỉ ... KV... Tổ... KP...
        let remaining = postCccdText.substring(addressStartIndex).trim();

        // Tìm KV (KV21, KV01...)
        // Thường KV nằm ở cuối phần địa chỉ, trước phần Tổ/KP cuối cùng
        const kvMatch = remaining.match(/KV\d+/i);
        let areaId = 'kv01'; // Default fallback
        let rawAddress = remaining;
        let groupName = 'Tổ --';

        if (kvMatch) {
            areaId = kvMatch[0].toLowerCase();
            const kvIndex = remaining.indexOf(kvMatch[0]);
            
            // Địa chỉ là phần trước KV
            rawAddress = remaining.substring(0, kvIndex).trim();
            
            // Phần sau KV là Tổ và Khu phố (Cột cuối)
            const postKvText = remaining.substring(kvIndex + kvMatch[0].length).trim();
            
            // Trích xuất Tổ từ cột cuối (VD: "Tổ 1 Khu phố 3")
            const groupMatch = postKvText.match(/Tổ\s*(\d+)/i);
            if (groupMatch) {
                groupName = `Tổ ${groupMatch[1]}`;
            }
        }

        // Clean Address
        rawAddress = rawAddress.replace(/^[,.\-\s]+/, '').replace(/[,.\-\s]+$/, '');
        // STT
        const sttMatch = trimmedLine.match(/^\d+/);
        const stt = sttMatch ? sttMatch[0] : '0';

        // 9. MAPPING HỆ THỐNG
        const unitId = getUnitIdFromAreaId(areaId);
        const neighborhoodId = getNeighborhoodIdFromAreaId(areaId);

        const parsedVoter: ParsedVoter = {
          name,
          dob: dob || '', // Cho phép rỗng nếu force add
          gender,
          cccd,
          ethnic: ethnic || 'Kinh',
          voter_card_number: `${areaId.toUpperCase()}-${stt.padStart(4, '0')}`,
          address: rawAddress.toUpperCase(), 
          group_name: groupName,
          neighborhood_id: neighborhoodId,
          unit_id: unitId,
          area_id: areaId, 
          voting_status: 'chua-bau',
          residence_status: residenceStatus
        };

        // Nếu thiếu DOB, thêm vào danh sách lỗi NHƯNG cho phép Force Add
        if (!dob) {
             failedList.push({
                lineIndex: index + 1,
                rawContent: trimmedLine,
                reason: 'Thiếu thông tin Ngày sinh.',
                suggestion: 'Có thể "Thêm" để chấp nhận (Ngày sinh sẽ để trống).',
                canForceAdd: true,
                parsedData: parsedVoter
            });
            return;
        }

        votersMap.set(cccd, parsedVoter);
      });

      const votersToInsert = Array.from(votersMap.values());
      
      // BATCH INSERT TO SUPABASE
      if (votersToInsert.length > 0) {
          const BATCH_SIZE = 100;
          for (let i = 0; i < votersToInsert.length; i += BATCH_SIZE) {
              const batch = votersToInsert.slice(i, i + BATCH_SIZE);
              const { error } = await supabase.from('voters').upsert(batch, { onConflict: 'cccd' });
              if (error) {
                  addLog(`Lỗi database batch ${i}: ${error.message}`, 'error');
              }
          }
      }

      setResult({
          totalProcessed: processedCount,
          successCount: votersToInsert.length,
          failedRecords: failedList
      });

      const hasError = failedList.length > 0;
      addLog(`Hoàn tất! Thành công: ${votersToInsert.length}, Cần kiểm tra: ${failedList.length}`, hasError ? 'error' : 'success');
      
    } catch (err: any) {
      addLog('Lỗi hệ thống: ' + err.message, 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className={`space-y-8 pb-40 ${isLargeText ? 'text-lg' : 'text-base'}`}>
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b-4 border-primary pb-6">
        <div className="flex items-center gap-4">
          <button onClick={onBack} className="size-12 rounded-2xl bg-white border-2 flex items-center justify-center text-slate-400 hover:text-primary transition-all shadow-sm">
            <span className="material-symbols-outlined">arrow_back</span>
          </button>
          <div>
            <h1 className="text-3xl font-black uppercase text-slate-900 leading-none">Trung tâm nhập liệu</h1>
            <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mt-2 flex items-center gap-2">
               <span className="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
               Trình trích xuất đồng bộ theo MASTER DATA 45 KVBP
            </p>
          </div>
        </div>
        <button onClick={handleClearData} className="px-6 py-3 bg-red-50 text-red-600 border-2 border-red-100 rounded-xl font-black text-[10px] uppercase tracking-widest hover:bg-red-600 hover:text-white transition-all">
          Làm sạch hệ thống
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* INPUT SECTION */}
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white p-8 rounded-[2.5rem] border-2 border-slate-100 shadow-xl space-y-6">
            <div className="flex justify-between items-center">
               <h3 className="text-sm font-black uppercase text-slate-900 flex items-center gap-2">
                 <span className="material-symbols-outlined text-primary">description</span>
                 Dán dữ liệu thô (Copy từ Excel/PDF)
               </h3>
               <div className="flex gap-2">
                   <span className="text-[10px] font-black text-blue-600 uppercase bg-blue-50 px-3 py-1 rounded-lg">STT</span>
                   <span className="text-[10px] font-black text-blue-600 uppercase bg-blue-50 px-3 py-1 rounded-lg">Họ Tên</span>
                   <span className="text-[10px] font-black text-blue-600 uppercase bg-blue-50 px-3 py-1 rounded-lg">Ngày Sinh</span>
                   <span className="text-[10px] font-black text-blue-600 uppercase bg-blue-50 px-3 py-1 rounded-lg">CCCD</span>
                   <span className="text-[10px] font-black text-slate-400 uppercase bg-slate-50 px-3 py-1 rounded-lg border border-slate-100">...</span>
               </div>
            </div>
            <textarea 
              value={rawData}
              onChange={(e) => setRawData(e.target.value)}
              placeholder="Paste nội dung danh sách cử tri vào đây..."
              className="w-full h-[400px] p-6 bg-slate-50 border-2 border-dashed border-slate-200 rounded-3xl font-mono text-xs focus:ring-4 focus:ring-primary/10 focus:bg-white outline-none transition-all custom-scrollbar shadow-inner"
            />
            <div className="flex justify-between items-center pt-4">
              <p className="text-xs font-bold text-slate-400 italic">Hệ thống sẽ tự động bỏ qua dòng tiêu đề.</p>
              <button 
                onClick={handleImport}
                disabled={isProcessing || !rawData.trim()}
                className="px-12 py-5 bg-primary text-white rounded-2xl font-black uppercase text-xs shadow-2xl shadow-primary/30 hover:scale-[1.02] active:scale-95 transition-all flex items-center gap-3 disabled:opacity-50"
              >
                {isProcessing ? <span className="material-symbols-outlined animate-spin">sync</span> : <span className="material-symbols-outlined text-2xl">database_upload</span>}
                {isProcessing ? 'Đang xử lý...' : 'Phân tích & Nạp dữ liệu'}
              </button>
            </div>
          </div>

          {/* REPORT SECTION (HIỂN THỊ KHI CÓ KẾT QUẢ) */}
          {result && (
            <div className="animate-in slide-in-from-bottom-4 space-y-6">
                
                {/* Summary Cards */}
                <div className="grid grid-cols-3 gap-4">
                    <div className="bg-slate-900 text-white p-6 rounded-2xl">
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-60">Tổng xử lý</p>
                        <p className="text-3xl font-black mt-1">{result.totalProcessed}</p>
                    </div>
                    <div className="bg-emerald-500 text-white p-6 rounded-2xl">
                        <p className="text-[10px] font-black uppercase tracking-widest opacity-80">Thêm thành công</p>
                        <p className="text-3xl font-black mt-1">{result.successCount}</p>
                    </div>
                    <div className={`${result.failedRecords.length > 0 ? 'bg-admin-red' : 'bg-slate-100 text-slate-400'} text-white p-6 rounded-2xl transition-colors`}>
                        <p className={`text-[10px] font-black uppercase tracking-widest ${result.failedRecords.length > 0 ? 'opacity-80' : ''}`}>Cần khắc phục</p>
                        <p className={`text-3xl font-black mt-1 ${result.failedRecords.length === 0 ? 'text-slate-300' : ''}`}>{result.failedRecords.length}</p>
                    </div>
                </div>

                {/* Error Table */}
                {result.failedRecords.length > 0 && (
                    <div className="bg-white border-2 border-red-100 rounded-[2rem] overflow-hidden shadow-xl">
                        <div className="px-8 py-4 bg-red-50 border-b border-red-100 flex items-center gap-3">
                            <span className="material-symbols-outlined text-admin-red">report_problem</span>
                            <h3 className="font-black text-admin-red uppercase text-sm">Chi tiết các dòng lỗi ({result.failedRecords.length})</h3>
                        </div>
                        <div className="overflow-x-auto max-h-[400px] custom-scrollbar">
                            <table className="w-full text-left">
                                <thead className="bg-slate-50 text-[10px] font-black uppercase text-slate-500 sticky top-0 shadow-sm">
                                    <tr>
                                        <th className="px-6 py-4 w-16">Dòng</th>
                                        <th className="px-6 py-4">Nội dung gốc</th>
                                        <th className="px-6 py-4 w-48">Lý do lỗi</th>
                                        <th className="px-6 py-4 w-48">Gợi ý</th>
                                        <th className="px-6 py-4 w-32 text-center">Thao tác</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100 text-xs">
                                    {result.failedRecords.map((rec, idx) => (
                                        <tr key={idx} className="hover:bg-red-50/30 transition-colors">
                                            <td className="px-6 py-4 font-bold text-slate-400 text-center">{rec.lineIndex}</td>
                                            <td className="px-6 py-4 font-mono text-slate-600 truncate max-w-xs" title={rec.rawContent}>{rec.rawContent}</td>
                                            <td className="px-6 py-4 font-bold text-admin-red">{rec.reason}</td>
                                            <td className="px-6 py-4 font-medium text-slate-500 italic">{rec.suggestion}</td>
                                            <td className="px-6 py-4 text-center">
                                                {rec.canForceAdd ? (
                                                    <button 
                                                        onClick={() => handleForceAdd(rec)}
                                                        className="px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded-lg font-black text-[10px] uppercase hover:bg-emerald-200 transition-all shadow-sm flex items-center gap-1 mx-auto"
                                                    >
                                                        <span className="material-symbols-outlined text-xs">add_circle</span> Thêm ngay
                                                    </button>
                                                ) : (
                                                    <span className="text-[10px] text-slate-400 font-bold uppercase">Cần sửa file</span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="p-4 bg-slate-50 border-t border-slate-100 text-center">
                            <p className="text-[10px] font-bold text-slate-400 uppercase">Vui lòng sửa các dòng trên trong file gốc và thực hiện nhập lại hoặc chọn "Thêm ngay" với dữ liệu còn thiếu.</p>
                        </div>
                    </div>
                )}
            </div>
          )}
        </div>

        {/* LOG SECTION */}
        <div className="space-y-6">
           <div className="bg-slate-900 text-white p-8 rounded-[2.5rem] shadow-2xl space-y-6 sticky top-24">
              <h3 className="font-black uppercase tracking-widest text-[10px] text-primary flex items-center gap-2">
                <span className="material-symbols-outlined text-sm">terminal</span>
                Nhật ký xử lý hệ thống
              </h3>
              <div className="space-y-3 max-h-[450px] overflow-y-auto custom-scrollbar pr-2 text-[10px]">
                {importLogs.length === 0 && <p className="text-slate-500 italic">Sẵn sàng phân tích theo bộ chuẩn AN_PHU_LOCATIONS...</p>}
                {importLogs.map((log, i) => (
                  <div key={i} className={`font-bold p-3 rounded-xl border border-white/5 animate-in slide-in-from-right-4 ${
                    log.type === 'error' ? 'bg-red-500/10 text-red-400' :
                    log.type === 'success' ? 'bg-emerald-500/10 text-emerald-400' :
                    'bg-white/5 text-slate-400'
                  }`}>
                    {log.msg}
                  </div>
                ))}
              </div>
           </div>
        </div>
      </div>
    </div>
  );
};
