package paper

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	papermodel "openresearch-backend/models/paper"
	paperrepo "openresearch-backend/repo/paper"
)

const presenceTTL = 35 * time.Second

type presenceEntry struct {
	UserID        uint
	UserName      string
	Email         string
	MemberRole    string
	VersionID     uint
	VersionNumber uint
	LastSeen      time.Time
}

var globalPresence = struct {
	mu    sync.Mutex
	peers map[uint]map[uint]presenceEntry
}{
	peers: make(map[uint]map[uint]presenceEntry),
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cập nhật & truy vấn danh sách đồng tác giả đang mở cùng bản thảo
// - Cách hoạt động :
//   1. Kiểm tra userID là thành viên dự án và paperID thuộc đúng projectID.
//   2. Nếu action == "leave": gỡ ngay userID khỏi phòng presence trong RAM.
//   3. Tra tên, email, vai trò (PRIMARY_OWNER/OWNER/MEMBER) và số phiên bản từ DB.
//   4. Lưu mốc thời gian trong RAM theo paperID (TTL 35s), dọn mục hết hạn và trả
//      về danh sách đồng tác giả KHÁC được sắp xếp ổn định theo UserID.
// - Lưu ý          : Hoạt động thuần trong RAM, không cần thêm bảng MySQL hay Redis
// --------------------------------------------------------------------------
func (s *service) TouchPaperPresence(
	ctx context.Context,
	userID uint,
	projectID uint,
	paperID uint,
	versionID uint,
	action string,
) ([]papermodel.PaperPresencePeer, *ServiceError) {
	proj, svcErr := s.requireProjectMembership(ctx, projectID, userID)
	if svcErr != nil {
		return nil, svcErr
	}
	if _, err := s.paperRepo.FindPaperRowByID(ctx, projectID, paperID); err != nil {
		if err == paperrepo.ErrPaperNotFound {
			return nil, &ServiceError{StatusCode: 404, Message: err.Error()}
		}
		return nil, &ServiceError{StatusCode: 500, Message: "Không thể kiểm tra bản thảo", Err: err}
	}

	if strings.EqualFold(strings.TrimSpace(action), "leave") {
		globalPresence.mu.Lock()
		if room, exists := globalPresence.peers[paperID]; exists {
			delete(room, userID)
			if len(room) == 0 {
				delete(globalPresence.peers, paperID)
			}
		}
		globalPresence.mu.Unlock()
		return []papermodel.PaperPresencePeer{}, nil
	}

	userName := "Đồng tác giả"
	userEmail := ""
	memberRole := "MEMBER"
	if proj.IsPrimaryOwner {
		memberRole = "PRIMARY_OWNER"
	} else if proj.IsOwner {
		memberRole = "OWNER"
	}

	if member, mErr := s.projectRepo.GetMemberDetail(ctx, projectID, userID); mErr == nil && member != nil {
		if cleanName := strings.TrimSpace(member.UserName); cleanName != "" {
			userName = cleanName
		}
		userEmail = strings.TrimSpace(member.Email)
		if member.IsPrimaryOwner {
			memberRole = "PRIMARY_OWNER"
		} else if member.IsOwner || strings.EqualFold(member.MemberRole, "OWNER") {
			memberRole = "OWNER"
		}
	}

	var versionNumber uint
	if versionID > 0 {
		if ver, vErr := s.paperRepo.FindVersionByID(ctx, paperID, versionID); vErr == nil && ver != nil {
			versionNumber = ver.VersionNumber
		}
	}

	now := time.Now()
	cutoff := now.Add(-presenceTTL)

	globalPresence.mu.Lock()
	defer globalPresence.mu.Unlock()

	if globalPresence.peers == nil {
		globalPresence.peers = make(map[uint]map[uint]presenceEntry)
	}
	room, exists := globalPresence.peers[paperID]
	if !exists {
		room = make(map[uint]presenceEntry)
		globalPresence.peers[paperID] = room
	}

	room[userID] = presenceEntry{
		UserID:        userID,
		UserName:      userName,
		Email:         userEmail,
		MemberRole:    memberRole,
		VersionID:     versionID,
		VersionNumber: versionNumber,
		LastSeen:      now,
	}

	others := make([]papermodel.PaperPresencePeer, 0, len(room))
	for uid, entry := range room {
		if entry.LastSeen.Before(cutoff) {
			delete(room, uid)
			continue
		}
		if uid == userID {
			continue
		}
		others = append(others, papermodel.PaperPresencePeer{
			UserID:        entry.UserID,
			UserName:      entry.UserName,
			Email:         entry.Email,
			MemberRole:    entry.MemberRole,
			VersionID:     entry.VersionID,
			VersionNumber: entry.VersionNumber,
			LastSeen:      entry.LastSeen.Format("15:04:05"),
		})
	}
	if len(room) == 0 {
		delete(globalPresence.peers, paperID)
	}

	sort.Slice(others, func(i, j int) bool {
		return others[i].UserID < others[j].UserID
	})

	return others, nil
}
