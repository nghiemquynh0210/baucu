import { createClient } from '@supabase/supabase-js';

// Hàm helper để lấy biến môi trường an toàn trên nhiều môi trường build khác nhau (Vite, Webpack, etc.)
const getEnvVar = (key: string) => {
  try {
    // @ts-ignore
    if (typeof process !== 'undefined' && process.env && process.env[key]) {
      // @ts-ignore
      return process.env[key];
    }
    // @ts-ignore
    if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env[key]) {
      // @ts-ignore
      return import.meta.env[key];
    }
  } catch (e) {
    // Fallback lặng lẽ nếu truy cập env thất bại
  }
  return undefined;
};

/**
 * Cấu hình kết nối Supabase
 * Sử dụng URL và Key được cung cấp từ người dùng:
 * URL: https://wimauldqyotovflfowjw.supabase.co
 * API Key: sb_publishable_9Mn89B57Bd8-CGY59sluIQ_SWhWmelE
 */
const SUPABASE_URL = getEnvVar('REACT_APP_SUPABASE_URL') || 'https://wimauldqyotovflfowjw.supabase.co';
const SUPABASE_ANON_KEY = getEnvVar('REACT_APP_SUPABASE_ANON_KEY') || 'sb_publishable_9Mn89B57Bd8-CGY59sluIQ_SWhWmelE';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Helper để lấy URL ảnh avatar từ storage
export const getStorageUrl = (path: string) => {
  return `${SUPABASE_URL}/storage/v1/object/public/${path}`;
};
