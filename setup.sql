
-- 1. EXTENSIONS
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. BẢNG VOTERS
CREATE TABLE IF NOT EXISTS voters (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  dob TEXT,
  gender TEXT,
  ethnic TEXT DEFAULT 'Kinh',
  cccd TEXT UNIQUE,
  voter_card_number TEXT,
  address TEXT,
  neighborhood_id TEXT,
  unit_id TEXT,
  area_id TEXT,
  group_name TEXT,
  residence_status TEXT DEFAULT 'thuong-tru',
  voting_status TEXT DEFAULT 'chua-bau',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 3. BẢNG CANDIDATES
CREATE TABLE IF NOT EXISTS candidates (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  level TEXT CHECK (level IN ('phuong', 'thanh-pho', 'quoc-hoi')),
  unit_id TEXT,
  neighborhood_id TEXT,
  dob TEXT,
  gender TEXT,
  title TEXT,
  hometown TEXT,
  areas TEXT[],
  avatar_url TEXT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 4. BẢNG AREA_STATS
CREATE TABLE IF NOT EXISTS area_stats (
  area_id TEXT PRIMARY KEY,
  total_voters INTEGER DEFAULT 0,
  issued_votes INTEGER DEFAULT 0,
  received_votes INTEGER DEFAULT 0,
  valid_votes INTEGER DEFAULT 0,
  invalid_votes INTEGER DEFAULT 0,
  is_locked BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. BẢNG VOTING_RESULTS
CREATE TABLE IF NOT EXISTS voting_results (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  area_id TEXT NOT NULL,
  candidate_id UUID NOT NULL,
  votes INTEGER DEFAULT 0,
  is_locked BOOLEAN DEFAULT FALSE,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  CONSTRAINT unique_area_candidate UNIQUE (area_id, candidate_id)
);

-- 6. BẢNG PROFILES
CREATE TABLE IF NOT EXISTS profiles (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  username TEXT UNIQUE,
  full_name TEXT,
  role TEXT CHECK (role IN ('super_admin', 'admin_phuong', 'ban_chi_dao', 'to_bau_cu', 'giam_sat', 'khach')),
  unit_id TEXT,
  area_id TEXT,
  phone TEXT,
  email TEXT,
  status TEXT DEFAULT 'active' CHECK (status IN ('active', 'locked', 'pending')),
  permissions JSONB,
  last_active TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Đảm bảo các cột tồn tại
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS full_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS unit_id TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS area_id TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS phone TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS email TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'active';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS permissions JSONB;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS last_active TIMESTAMP WITH TIME ZONE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW();

-- 7. BẢNG SYSTEM_LOGS
CREATE TABLE IF NOT EXISTS system_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_name TEXT,
  action TEXT,
  details TEXT,
  ip_address TEXT,
  status TEXT DEFAULT 'success',
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 8. DATABASE FUNCTION: Tạo User (Auth + Profile)
DROP FUNCTION IF EXISTS create_system_user;

CREATE OR REPLACE FUNCTION create_system_user(
    p_email TEXT,
    p_password TEXT,
    p_username TEXT,
    p_full_name TEXT,
    p_role TEXT,
    p_unit_id TEXT DEFAULT NULL,
    p_area_id TEXT DEFAULT NULL,
    p_phone TEXT DEFAULT NULL,
    p_permissions JSONB DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER -- Chạy với quyền admin (postgres)
AS $$
DECLARE
    v_user_id UUID;
    v_encrypted_pw TEXT;
BEGIN
    -- Kiểm tra trùng username trong profiles
    IF EXISTS (SELECT 1 FROM public.profiles WHERE username = p_username) THEN
        RAISE EXCEPTION 'Tên đăng nhập "%" đã tồn tại', p_username;
    END IF;

    -- Kiểm tra trùng email trong auth.users
    IF EXISTS (SELECT 1 FROM auth.users WHERE email = p_email) THEN
        RAISE EXCEPTION 'Email "%" đã được sử dụng', p_email;
    END IF;

    v_user_id := gen_random_uuid();
    v_encrypted_pw := crypt(p_password, gen_salt('bf'));

    -- 1. Insert vào auth.users (Tạo tài khoản đăng nhập)
    INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password, 
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data, 
        created_at, updated_at
    ) VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_user_id,
        'authenticated',
        'authenticated',
        p_email,
        v_encrypted_pw,
        NOW(),
        '{"provider":"email","providers":["email"]}',
        jsonb_build_object('full_name', p_full_name, 'role', p_role),
        NOW(),
        NOW()
    );

    -- 2. Insert vào public.profiles (Tạo hồ sơ quản lý)
    INSERT INTO public.profiles (
        id, username, email, full_name, role, 
        unit_id, area_id, phone, permissions, 
        status, created_at
    ) VALUES (
        v_user_id, p_username, p_email, p_full_name, p_role, 
        p_unit_id, p_area_id, p_phone, p_permissions, 
        'active', NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        username = EXCLUDED.username,
        email = EXCLUDED.email,
        full_name = EXCLUDED.full_name,
        role = EXCLUDED.role,
        unit_id = EXCLUDED.unit_id,
        area_id = EXCLUDED.area_id,
        phone = EXCLUDED.phone,
        permissions = EXCLUDED.permissions,
        status = 'active';

    RETURN v_user_id;
END;
$$;

-- 9. DATABASE FUNCTION: Cập nhật User (Bao gồm Password)
DROP FUNCTION IF EXISTS update_system_user;

CREATE OR REPLACE FUNCTION update_system_user(
    p_user_id UUID,
    p_full_name TEXT,
    p_role TEXT,
    p_password TEXT DEFAULT NULL,
    p_unit_id TEXT DEFAULT NULL,
    p_area_id TEXT DEFAULT NULL,
    p_phone TEXT DEFAULT NULL,
    p_permissions JSONB DEFAULT NULL,
    p_status TEXT DEFAULT 'active'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER -- Chạy với quyền admin để update auth.users
AS $$
BEGIN
    -- 1. Cập nhật bảng profiles
    UPDATE public.profiles
    SET 
        full_name = p_full_name,
        role = p_role,
        unit_id = p_unit_id,
        area_id = p_area_id,
        phone = p_phone,
        permissions = p_permissions,
        status = p_status
    WHERE id = p_user_id;

    -- 2. Cập nhật metadata trong auth.users (để đồng bộ role/tên)
    UPDATE auth.users
    SET 
        raw_user_meta_data = jsonb_build_object('full_name', p_full_name, 'role', p_role),
        updated_at = NOW()
    WHERE id = p_user_id;

    -- 3. Cập nhật mật khẩu NẾU có nhập (không rỗng)
    IF p_password IS NOT NULL AND p_password <> '' THEN
        UPDATE auth.users
        SET encrypted_password = crypt(p_password, gen_salt('bf'))
        WHERE id = p_user_id;
    END IF;
END;
$$;

-- 10. DATABASE FUNCTION: Xóa User (Xóa sạch Auth + Profile)
DROP FUNCTION IF EXISTS delete_system_user;

CREATE OR REPLACE FUNCTION delete_system_user(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER -- Chạy với quyền admin để xóa từ auth.users
AS $$
BEGIN
    -- Xóa profile trước (nếu chưa có cascade)
    DELETE FROM public.profiles WHERE id = p_user_id;
    -- Xóa auth user
    DELETE FROM auth.users WHERE id = p_user_id;
END;
$$;

-- Cấp quyền thực thi hàm cho mọi người
GRANT EXECUTE ON FUNCTION create_system_user TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION update_system_user TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION delete_system_user TO anon, authenticated, service_role;

-- --- SECURITY & PERMISSIONS CONFIGURATION (QUAN TRỌNG: FIX LỖI QUERY SCHEMA) ---

-- 1. Bật RLS cho tất cả các bảng quan trọng
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE area_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE voting_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE system_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE voters ENABLE ROW LEVEL SECURITY;
ALTER TABLE candidates ENABLE ROW LEVEL SECURITY;

-- 2. Tạo Policy "Allow All" cho phép truy cập thoải mái (Do logic phân quyền xử lý ở App)
-- Lưu ý: Xóa policy cũ trước khi tạo để tránh lỗi trùng tên
DROP POLICY IF EXISTS "Allow all profiles" ON profiles;
CREATE POLICY "Allow all profiles" ON profiles FOR ALL USING (true);

DROP POLICY IF EXISTS "Allow all area_stats" ON area_stats;
CREATE POLICY "Allow all area_stats" ON area_stats FOR ALL USING (true);

DROP POLICY IF EXISTS "Allow all voting_results" ON voting_results;
CREATE POLICY "Allow all voting_results" ON voting_results FOR ALL USING (true);

DROP POLICY IF EXISTS "Allow all system_logs" ON system_logs;
CREATE POLICY "Allow all system_logs" ON system_logs FOR ALL USING (true);

DROP POLICY IF EXISTS "Allow all voters" ON voters;
CREATE POLICY "Allow all voters" ON voters FOR ALL USING (true);

DROP POLICY IF EXISTS "Allow all candidates" ON candidates;
CREATE POLICY "Allow all candidates" ON candidates FOR ALL USING (true);

-- 3. CẤP QUYỀN TRUY CẬP RÕ RÀNG VÀO SCHEMA PUBLIC
-- Đây là bước quan trọng nhất để sửa lỗi "Database error querying schema"
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;

GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, anon, authenticated, service_role;

-- 4. THIẾT LẬP QUYỀN MẶC ĐỊNH (Cho các bảng tạo trong tương lai)
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;

-- 5. RELOAD CONFIG
NOTIFY pgrst, 'reload config';
