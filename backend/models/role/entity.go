package role

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Thực thể ánh xạ bảng role trong MySQL
// - Cách hoạt động : Định nghĩa hai vai trò chuẩn của hệ thống (Admin và Researcher)
// - Lưu ý          : Gắn tường minh gorm:"column:..." cho mọi trường
// --------------------------------------------------------------------------
type Role struct {
	Id          uint   `json:"id" gorm:"column:id;primaryKey;autoIncrement"`
	Name        string `json:"name" gorm:"column:role_name;size:50;uniqueIndex;not null"`
	Description string `json:"description" gorm:"column:description;type:text"`
}

func (Role) TableName() string {
	return "role"
}
