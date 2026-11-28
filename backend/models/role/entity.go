package role

type Role struct {
	Id          uint   `binding:"required" json:"id" gorm:"primaryKey"`
	Name        string `binding:"required" json:"name" gorm:"column:role_name"`
	Description string `binding:"required" json:"description"`
}

func (Role) TableName() string {
	return "role"
}
