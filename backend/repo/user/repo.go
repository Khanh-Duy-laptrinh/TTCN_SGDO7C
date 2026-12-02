package user

import (
	"context"

	usermodel "openresearch-backend/models/user"

	"gorm.io/gorm"
)

type Repository interface {
	FindByEmail(ctx context.Context, email string) (*usermodel.User, error)
	FindByID(ctx context.Context, id uint) (*usermodel.User, error)
	Create(ctx context.Context, user *usermodel.User) error
	UpdateFields(ctx context.Context, id uint, updates map[string]interface{}) error
	CountByRoleID(ctx context.Context, roleID uint) (int64, error)
}

type repository struct {
	db *gorm.DB
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

func (r *repository) FindByEmail(ctx context.Context, email string) (*usermodel.User, error) {
	var user usermodel.User
	err := r.db.WithContext(ctx).Where("email = ?", email).First(&user).Error
	if err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *repository) FindByID(ctx context.Context, id uint) (*usermodel.User, error) {
	var user usermodel.User
	err := r.db.WithContext(ctx).Where("id = ?", id).First(&user).Error
	if err != nil {
		return nil, err
	}
	return &user, nil
}

func (r *repository) Create(ctx context.Context, user *usermodel.User) error {
	return r.db.WithContext(ctx).Create(user).Error
}

func (r *repository) UpdateFields(ctx context.Context, id uint, updates map[string]interface{}) error {
	if len(updates) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Model(&usermodel.User{}).Where("id = ?", id).Updates(updates).Error
}

func (r *repository) CountByRoleID(ctx context.Context, roleID uint) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&usermodel.User{}).Where("role_id = ?", roleID).Count(&count).Error
	return count, err
}
