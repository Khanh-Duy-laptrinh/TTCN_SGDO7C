package category

import (
	"context"
	"strings"

	categorymodel "openresearch-backend/models/category"

	"gorm.io/gorm"
)

type Repository interface {
	FindAll(ctx context.Context) ([]categorymodel.Category, error)
	FindByID(ctx context.Context, id uint) (*categorymodel.Category, error)
	FindByName(ctx context.Context, name string) (*categorymodel.Category, error)
	FindOrCreateByName(ctx context.Context, name string) (*categorymodel.Category, error)
	SeedDefaultsIfEmpty(ctx context.Context) error
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

// normalizeCategoryName chuẩn hóa khoảng trắng thừa cho tên lĩnh vực nghiên cứu
func normalizeCategoryName(name string) string {
	return strings.Join(strings.Fields(strings.TrimSpace(name)), " ")
}

func (r *repository) FindAll(ctx context.Context) ([]categorymodel.Category, error) {
	var categories []categorymodel.Category
	err := r.db.WithContext(ctx).Order("id ASC").Find(&categories).Error
	if err != nil {
		return nil, err
	}
	return categories, nil
}

func (r *repository) FindByID(ctx context.Context, id uint) (*categorymodel.Category, error) {
	var cat categorymodel.Category
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&cat).Error
	if err != nil {
		return nil, err
	}
	return &cat, nil
}

func (r *repository) FindByName(ctx context.Context, name string) (*categorymodel.Category, error) {
	clean := normalizeCategoryName(name)
	var cat categorymodel.Category
	err := r.db.WithContext(ctx).
		Where("LOWER(TRIM(category_name)) = ?", strings.ToLower(clean)).
		First(&cat).Error
	if err != nil {
		return nil, err
	}
	return &cat, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tìm lĩnh vực theo tên không phân biệt hoa/thường hoặc tạo mới nếu chưa có
// - Cách hoạt động : Chuẩn hóa khoảng trắng, tra cứu trùng khớp LOWER(TRIM),
//                    nếu chưa tồn tại thì chèn mới vào bảng category để tái sử dụng
// - Lưu ý          : Thử tìm lại nếu gặp xung đột đồng thời trên unique index
// --------------------------------------------------------------------------
func (r *repository) FindOrCreateByName(ctx context.Context, name string) (*categorymodel.Category, error) {
	clean := normalizeCategoryName(name)
	if existing, err := r.FindByName(ctx, clean); err == nil {
		return existing, nil
	}

	newCat := categorymodel.Category{
		Name: clean,
	}
	if err := r.db.WithContext(ctx).Create(&newCat).Error; err != nil {
		if existing, findErr := r.FindByName(ctx, clean); findErr == nil {
			return existing, nil
		}
		return nil, err
	}
	return &newCat, nil
}

func (r *repository) SeedDefaultsIfEmpty(ctx context.Context) error {
	var count int64
	if err := r.db.WithContext(ctx).Model(&categorymodel.Category{}).Count(&count).Error; err != nil {
		return err
	}
	if count > 0 {
		return nil
	}

	defaults := []categorymodel.Category{
		{Name: "Trí tuệ nhân tạo (AI)", Description: "Nghiên cứu về các mô hình học sâu, học máy và agent thông minh"},
		{Name: "Xử lý ngôn ngữ tự nhiên (NLP)", Description: "Nghiên cứu về hiểu và sinh ngôn ngữ tự nhiên, LLM"},
		{Name: "Y sinh & Tin sinh học", Description: "Ứng dụng khoa học dữ liệu và AI vào phân tích y sinh"},
		{Name: "An toàn dữ liệu & Blockchain", Description: "Bảo mật thông tin, mật mã học và sổ cái phi tập trung"},
		{Name: "Khoa học máy tính", Description: "Cấu trúc dữ liệu, thuật toán và kiến trúc hệ thống máy tính"},
	}

	return r.db.WithContext(ctx).Create(&defaults).Error
}
