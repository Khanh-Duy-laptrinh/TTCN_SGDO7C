-- Migration: Bổ sung phân quyền hiển thị 3 cấp cho tài liệu khoa học tải lên (Giữ nguyên 20 bảng MySQL)
-- PUBLIC     : Công khai trong Kho Học liệu Hệ thống (/search?scope=system) cho mọi Researcher
-- PROJECT    : Mặc định cho PDF tải lên — mọi thành viên ACTIVE trong dự án đều thấy & sử dụng RAG
-- RESTRICTED : Chỉ Người tải lên (added_by) + Chủ nhiệm chính dự án + Danh sách thành viên được chỉ định

ALTER TABLE research_document
    ADD COLUMN visibility_scope VARCHAR(20) NOT NULL DEFAULT 'PUBLIC' AFTER source,
    ADD COLUMN allowed_user_ids JSON NULL AFTER visibility_scope,
    ADD CONSTRAINT chk_rsdoc_visibility_scope
        CHECK (visibility_scope IN ('PUBLIC', 'PROJECT', 'RESTRICTED'));

-- Chuẩn hóa dữ liệu cũ: các tệp PDF tải lên nội bộ mặc định đưa về phạm vi Dự án ('PROJECT');
-- các bài báo lưu từ OpenAlex giữ nguyên 'PUBLIC'
UPDATE research_document
SET visibility_scope = 'PROJECT'
WHERE LOWER(COALESCE(source, '')) = 'upload';
