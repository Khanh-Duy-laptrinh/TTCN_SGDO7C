package category

type Category struct {
	ID          uint   `json:"id" gorm:"primaryKey"`
	Name        string `json:"name" gorm:"column:category_name;uniqueIndex;not null"`
	Description string `json:"description" gorm:"column:description"`
	URL         string `json:"url" gorm:"column:url"`
}

func (Category) TableName() string {
	return "category"
}
