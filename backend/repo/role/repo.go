package role

import (
	"context"
	"errors"

	rolemodel "openresearch-backend/models/role"

	"gorm.io/gorm"
)

type Repository interface {
	FindByName(ctx context.Context, name string) (*rolemodel.Role, error)
	FindByID(ctx context.Context, id uint) (*rolemodel.Role, error)
	EnsureRole(ctx context.Context, name string, description string) (*rolemodel.Role, error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

func (r *repository) FindByName(ctx context.Context, name string) (*rolemodel.Role, error) {
	var role rolemodel.Role
	err := r.db.WithContext(ctx).Where("role_name = ?", name).First(&role).Error
	if err != nil {
		return nil, err
	}
	return &role, nil
}

func (r *repository) FindByID(ctx context.Context, id uint) (*rolemodel.Role, error) {
	var role rolemodel.Role
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&role).Error
	if err != nil {
		return nil, err
	}
	return &role, nil
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Đảm bảo vai trò chuẩn tồn tại trong bảng role (tìm hoặc tạo mới)
// - Cách hoạt động : Tìm theo role_name; nếu chưa có thì chèn bản ghi mới
// - Lưu ý          : Dùng khi khởi tạo hệ thống để đảm bảo Admin và Researcher luôn sẵn sàng
// --------------------------------------------------------------------------
func (r *repository) EnsureRole(ctx context.Context, name string, description string) (*rolemodel.Role, error) {
	existing, err := r.FindByName(ctx, name)
	if err == nil {
		return existing, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	created := &rolemodel.Role{
		Name:        name,
		Description: description,
	}
	if createErr := r.db.WithContext(ctx).Create(created).Error; createErr != nil {
		if retry, retryErr := r.FindByName(ctx, name); retryErr == nil {
			return retry, nil
		}
		return nil, createErr
	}
	return created, nil
}
