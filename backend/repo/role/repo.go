package role

import (
	"context"

	rolemodel "openresearch-backend/models/role"

	"gorm.io/gorm"
)

type Repository interface {
	FindByName(ctx context.Context, name string) (*rolemodel.Role, error)
	FindByID(ctx context.Context, id uint) (*rolemodel.Role, error)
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
