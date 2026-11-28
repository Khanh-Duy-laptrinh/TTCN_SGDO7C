package rsdocument

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	rsdocumentmodel "openresearch-backend/models/rsdocument"

	"gorm.io/gorm"
)

type repository struct {
	db *gorm.DB
}

type Repository interface {
	FindByKey(ctx context.Context, keyword rsdocumentmodel.DocumentFilter) ([]rsdocumentmodel.EntitySearchResult, error)
	FindDocumentByID(ctx context.Context, id uint) (*rsdocumentmodel.Entity, error)
	FindExistingDocument(ctx context.Context, openalexID, doi, arxivID, title string) (*rsdocumentmodel.Entity, error)
	CreateDocument(ctx context.Context, doc *rsdocumentmodel.Entity) error
	CheckReferenceExists(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, bool, error)
	AddReference(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, error)
	GetProjectReferences(ctx context.Context, projectID uint) ([]rsdocumentmodel.ReferenceDocumentResponse, error)
	RemoveReference(ctx context.Context, projectID uint, docID uint) error
}

type ExternalAPIRepository interface {
	FetchFromOpenAlex(ctx context.Context,
		filter rsdocumentmodel.DocumentFilter,

	) (*rsdocumentmodel.OpenAlexResponse, error)
}

type externalRepository struct {
	client *http.Client
	mailto string
}

func NewExternalRepository(client *http.Client, mailto string) ExternalAPIRepository {
	return &externalRepository{
		client: client,
		mailto: mailto,
	}
}

func (r *externalRepository) FetchFromOpenAlex(
	ctx context.Context,
	filter rsdocumentmodel.DocumentFilter,
) (*rsdocumentmodel.OpenAlexResponse, error) {
	const baseURL = "https://api.openalex.org/works"

	params := url.Values{}
	if filter.Keyword != "" {
		params.Set("search", filter.Keyword)
	}

	filterParts := make([]string, 0, 3)
	if filter.DOI != "" {
		filterParts = append(filterParts, "doi:"+filter.DOI)
	}
	if filter.YearFrom > 0 {
		filterParts = append(filterParts, fmt.Sprintf("from_publication_date:%d-01-01", filter.YearFrom))
	}
	if filter.YearTo > 0 {
		filterParts = append(filterParts, fmt.Sprintf("to_publication_date:%d-12-31", filter.YearTo))
	}
	if filter.AuthorName != "" {
		filterParts = append(filterParts, fmt.Sprintf("authorships.author.display_name.search:%s", filter.AuthorName))
	}
	if filter.Venue != "" {
		filterParts = append(filterParts, fmt.Sprintf("primary_location.source.display_name.search:%s", filter.Venue))
	}
	if filter.MinCitations > 0 {
		filterParts = append(filterParts, fmt.Sprintf("cited_by_count:>%d", filter.MinCitations-1))
	}
	if filter.IsOpenAccess != nil {
		filterParts = append(filterParts, fmt.Sprintf("is_oa:%t", *filter.IsOpenAccess))
	}
	params.Set("per-page", "100")
	params.Set("page", "1")
	if len(filterParts) > 0 {
		params.Set("filter", strings.Join(filterParts, ","))
	}

	params.Set("select", "id,doi,title,authorships,abstract_inverted_index,publication_year,primary_location,cited_by_count,open_access")
	if r.mailto != "" {
		params.Set("mailto", r.mailto)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, baseURL+"?"+params.Encode(), nil)
	if err != nil {
		return nil, fmt.Errorf("create OpenAlex request: %w", err)
	}

	httpClient := r.client
	if httpClient == nil {
		httpClient = http.DefaultClient
	}

	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("call OpenAlex: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("OpenAlex returned status %d", resp.StatusCode)
	}

	var data rsdocumentmodel.OpenAlexResponse
	if err := json.NewDecoder(resp.Body).Decode(&data); err != nil {
		return nil, fmt.Errorf("decode OpenAlex response: %w", err)
	}

	return &data, nil
}

func NewRepository(db *gorm.DB) Repository {
	return &repository{db: db}
}

func (r *repository) FindByKey(ctx context.Context, keyword rsdocumentmodel.DocumentFilter) ([]rsdocumentmodel.EntitySearchResult, error) {
	var results []rsdocumentmodel.EntitySearchResult

	query := r.db.WithContext(ctx).Model(&rsdocumentmodel.Entity{})

	if keyword.Keyword != "" {
		query = query.Where(
			"(title LIKE ? OR authors LIKE ? or abstract LIKE ?)",
			"%"+keyword.Keyword+"%",
			"%"+keyword.Keyword+"%",
			"%"+keyword.Keyword+"%",
		)
	}
	if keyword.DOI != "" {
		query = query.Where("doi = ?", keyword.DOI)
	}
	if keyword.YearFrom > 0 {
		query = query.Where("publication_year >= ?", keyword.YearFrom)
	}
	if keyword.YearTo > 0 {
		query = query.Where("publication_year <= ?", keyword.YearTo)
	}
	if keyword.MinCitations > 0 {
		query = query.Where("citation_count >= ?", keyword.MinCitations)
	}
	if keyword.IsOpenAccess != nil {
		query = query.Where("is_open_access = ?", *keyword.IsOpenAccess)
	}
	if keyword.AuthorName != "" {
		query = query.Where("authors like ?", "%"+keyword.AuthorName+"%")
	}
	if keyword.Venue != "" {
		query = query.Where("venue LIKE ?", "%"+keyword.Venue+"%")
	}

	if err := query.Find(&results).Error; err != nil {
		return nil, err
	}
	return results, nil
}

func (r *repository) FindDocumentByID(ctx context.Context, id uint) (*rsdocumentmodel.Entity, error) {
	var doc rsdocumentmodel.Entity
	if err := r.db.WithContext(ctx).First(&doc, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &doc, nil
}

func (r *repository) FindExistingDocument(ctx context.Context, openalexID, doi, arxivID, title string) (*rsdocumentmodel.Entity, error) {
	// 1. Kiểm tra theo DOI (chuẩn hóa loại bỏ prefix https://doi.org/)
	cleanDOI := strings.ToLower(strings.TrimSpace(doi))
	cleanDOI = strings.TrimPrefix(cleanDOI, "https://doi.org/")
	cleanDOI = strings.TrimPrefix(cleanDOI, "http://doi.org/")
	cleanDOI = strings.TrimSpace(cleanDOI)

	if cleanDOI != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("LOWER(TRIM(doi)) = ? OR doi LIKE ?", cleanDOI, "%"+cleanDOI+"%").
			First(&doc).Error
		if err == nil {
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// 2. Kiểm tra theo OpenAlex ID
	cleanOpenAlex := strings.TrimSpace(openalexID)
	if cleanOpenAlex != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("openalex_id = ? OR openalex_id LIKE ?", cleanOpenAlex, "%"+cleanOpenAlex+"%").
			First(&doc).Error
		if err == nil {
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// 3. Kiểm tra theo Arxiv ID
	cleanArxiv := strings.TrimSpace(arxivID)
	if cleanArxiv != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("arxiv_id = ?", cleanArxiv).
			First(&doc).Error
		if err == nil {
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	// 4. Kiểm tra theo tiêu đề (title)
	cleanTitle := strings.ToLower(strings.TrimSpace(title))
	if cleanTitle != "" {
		var doc rsdocumentmodel.Entity
		err := r.db.WithContext(ctx).
			Where("LOWER(TRIM(title)) = ?", cleanTitle).
			First(&doc).Error
		if err == nil {
			return &doc, nil
		}
		if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	return nil, nil
}

func (r *repository) CreateDocument(ctx context.Context, doc *rsdocumentmodel.Entity) error {
	return r.db.WithContext(ctx).Create(doc).Error
}

func (r *repository) CheckReferenceExists(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, bool, error) {
	var ref rsdocumentmodel.ReferenceDocument
	err := r.db.WithContext(ctx).
		Where("project_id = ? AND research_document_id = ?", projectID, docID).
		First(&ref).Error
	if err == nil {
		return &ref, true, nil
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, false, nil
	}
	return nil, false, err
}

func (r *repository) AddReference(ctx context.Context, projectID uint, docID uint) (*rsdocumentmodel.ReferenceDocument, error) {
	ref := &rsdocumentmodel.ReferenceDocument{
		ProjectID:          projectID,
		ResearchDocumentID: docID,
		AddedAt:            time.Now(),
	}
	err := r.db.WithContext(ctx).Create(ref).Error
	return ref, err
}

func (r *repository) GetProjectReferences(ctx context.Context, projectID uint) ([]rsdocumentmodel.ReferenceDocumentResponse, error) {
	var refs []rsdocumentmodel.ReferenceDocument
	err := r.db.WithContext(ctx).
		Where("project_id = ?", projectID).
		Order("added_at DESC, id DESC").
		Find(&refs).Error
	if err != nil {
		return nil, err
	}
	if len(refs) == 0 {
		return []rsdocumentmodel.ReferenceDocumentResponse{}, nil
	}

	docIDs := make([]uint, 0, len(refs))
	for _, ref := range refs {
		docIDs = append(docIDs, ref.ResearchDocumentID)
	}

	var docs []rsdocumentmodel.Entity
	if err := r.db.WithContext(ctx).Where("id IN ?", docIDs).Find(&docs).Error; err != nil {
		return nil, err
	}

	docMap := make(map[uint]rsdocumentmodel.Entity, len(docs))
	for _, d := range docs {
		docMap[d.ID] = d
	}

	res := make([]rsdocumentmodel.ReferenceDocumentResponse, 0, len(refs))
	for _, ref := range refs {
		if d, ok := docMap[ref.ResearchDocumentID]; ok {
			res = append(res, rsdocumentmodel.ReferenceDocumentResponse{
				ReferenceID:        ref.ID,
				ProjectID:          ref.ProjectID,
				ResearchDocumentID: ref.ResearchDocumentID,
				AddedAt:            ref.AddedAt,
				Document:           d,
			})
		}
	}
	return res, nil
}

func (r *repository) RemoveReference(ctx context.Context, projectID uint, docID uint) error {
	return r.db.WithContext(ctx).
		Where("project_id = ? AND research_document_id = ?", projectID, docID).
		Delete(&rsdocumentmodel.ReferenceDocument{}).Error
}

