package dashboard

import (
	"context"

	dashmodel "openresearch-backend/models/dashboard"
	dashrepo "openresearch-backend/repo/dashboard"
	userrepo "openresearch-backend/repo/user"

	"golang.org/x/sync/errgroup"
)

type Service interface {
	LoadDashboardData(ctx context.Context, userID uint) (*dashmodel.DashboardResponse, error)
}

type service struct {
	dashRepo dashrepo.Repository
	userRepo userrepo.Repository
}

func NewService(dashRepo dashrepo.Repository, userRepo userrepo.Repository) Service {
	return &service{
		dashRepo: dashRepo,
		userRepo: userRepo,
	}
}

func (s *service) LoadDashboardData(ctx context.Context, userID uint) (*dashmodel.DashboardResponse, error) {
	g, ctxGroup := errgroup.WithContext(ctx)

	var userDTO dashmodel.UserDTO
	var summary dashmodel.SummaryKPI
	var projects []dashmodel.ProjectItem
	var documents []dashmodel.PaperItem
	var tasks []dashmodel.TaskItem

	// Nhóm 1: User (user_account)
	g.Go(func() error {
		user, err := s.userRepo.FindByID(ctxGroup, userID)
		if err != nil {
			return err
		}
		userDTO = dashmodel.UserDTO{
			ID:        user.Id,
			Name:      user.User_name,
			Email:     user.Email,
			AvatarURL: user.Avatar_url,
			Status:    user.Status,
		}
		return nil
	})

	// Nhóm 2: Summary KPI
	g.Go(func() error {
		res, err := s.dashRepo.GetSummaryKPI(ctxGroup, userID)
		if err != nil {
			return err
		}
		summary = res
		return nil
	})

	// Nhóm 3: Recent Projects (LIMIT 4)
	g.Go(func() error {
		res, err := s.dashRepo.GetRecentProjects(ctxGroup, userID, 4)
		if err != nil {
			return err
		}
		projects = res
		return nil
	})

	// Nhóm 4: Recent Papers (LIMIT 3)
	g.Go(func() error {
		res, err := s.dashRepo.GetRecentPapers(ctxGroup, userID, 3)
		if err != nil {
			return err
		}
		documents = res
		return nil
	})

	// Nhóm 5: Recent Tasks (LIMIT 3)
	g.Go(func() error {
		res, err := s.dashRepo.GetRecentTasks(ctxGroup, userID, 3)
		if err != nil {
			return err
		}
		tasks = res
		return nil
	})

	if err := g.Wait(); err != nil {
		return nil, err
	}

	// Đảm bảo không bao giờ trả về null ở frontend
	if projects == nil {
		projects = make([]dashmodel.ProjectItem, 0)
	}
	if documents == nil {
		documents = make([]dashmodel.PaperItem, 0)
	}
	if tasks == nil {
		tasks = make([]dashmodel.TaskItem, 0)
	}

	return &dashmodel.DashboardResponse{
		User:      userDTO,
		Summary:   summary,
		Projects:  projects,
		Documents: documents,
		Tasks:     tasks,
	}, nil
}
