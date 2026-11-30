// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bảng 10 màu sắc tuyển chọn + Sinh màu vô hạn theo Góc Vàng HSL (137.508°)
// - Cách hoạt động :
//   1. Bảng màu MEMBER_COLOR_PALETTE gồm 10 tông hoàn toàn độc lập (Đỏ, Xanh lá,
//      Xanh dương, Cam, Tím, Vàng, Ngọc lam, Hồng, Nâu đất, Xám than) cho 10 thành
//      viên đầu tiên (index 0..9).
//   2. Từ thành viên thứ 11 trở đi (index >= 10), hệ thống dùng thuật toán Góc Vàng
//      HSL (Golden Angle 137.508°) kết hợp luân phiên 3 tầng bão hòa/độ sáng để sinh
//      màu mới không lặp lại, đảm bảo tương phản WCAG khi hiển thị chữ.
//   3. Khi thành viên đã rời dự án (không còn trong colorMap), fallback sinh màu
//      riêng ở dải index >= 10 để không đụng màu với thành viên đang hoạt động.
// - Lưu ý          : Dùng đồng nhất trên thanh Workload, thẻ Kanban, form giao việc và Avatar comment
// --------------------------------------------------------------------------
export const MEMBER_COLOR_PALETTE = [
  {
    bg: "#fee2e2",
    text: "#b91c1c",
    border: "#fca5a5",
    dot: "#dc2626",
    avatarBg: "#dc2626",
    avatarText: "#ffffff",
  },
  {
    bg: "#dcfce7",
    text: "#15803d",
    border: "#86efac",
    dot: "#16a34a",
    avatarBg: "#16a34a",
    avatarText: "#ffffff",
  },
  {
    bg: "#dbeafe",
    text: "#1d4ed8",
    border: "#93c5fd",
    dot: "#2563eb",
    avatarBg: "#2563eb",
    avatarText: "#ffffff",
  },
  {
    bg: "#ffedd5",
    text: "#c2410c",
    border: "#fdba74",
    dot: "#ea580c",
    avatarBg: "#ea580c",
    avatarText: "#ffffff",
  },
  {
    bg: "#f3e8ff",
    text: "#7e22ce",
    border: "#d8b4fe",
    dot: "#9333ea",
    avatarBg: "#9333ea",
    avatarText: "#ffffff",
  },
  {
    bg: "#fef08a",
    text: "#854d0e",
    border: "#facc15",
    dot: "#ca8a04",
    avatarBg: "#ca8a04",
    avatarText: "#ffffff",
  },
  {
    bg: "#ccfbf1",
    text: "#0f766e",
    border: "#5eead4",
    dot: "#0d9488",
    avatarBg: "#0d9488",
    avatarText: "#ffffff",
  },
  {
    bg: "#fce7f3",
    text: "#be185d",
    border: "#f9a8d4",
    dot: "#db2777",
    avatarBg: "#db2777",
    avatarText: "#ffffff",
  },
  {
    bg: "#efebe9",
    text: "#5d4037",
    border: "#bcaaa4",
    dot: "#795548",
    avatarBg: "#795548",
    avatarText: "#ffffff",
  },
  {
    bg: "#e2e8f0",
    text: "#1e293b",
    border: "#94a3b8",
    dot: "#334155",
    avatarBg: "#334155",
    avatarText: "#ffffff",
  },
];

// Góc Vàng ~137.508° giúp chia đều vòng tròn màu sắc sao cho 2 vị trí liên tiếp luôn xa nhau
const GOLDEN_ANGLE = 137.508;

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Sinh bảng màu HSL theo Góc Vàng cho thành viên từ vị trí thứ 11 trở đi
// - Cách hoạt động :
//   1. Dịch góc Hue bằng (step * 137.508 + 78) mod 360 để không rơi vào dải lặp cố định.
//   2. Luân phiên 3 tầng bão hòa/độ sáng (tầng 0 ngọc đậm vừa, tầng 1 trầm khói, tầng 2
//      pastel sáng) cho từng thành viên để tăng độ phân biệt kể cả khi Hue tiệm cận.
//   3. Tự động kìm độ sáng điểm nhấn/chữ ở vùng vàng-lục (45°..165°) để chữ trắng trên
//      Avatar và chữ đậm trên nền pastel luôn đạt độ tương phản rõ nét.
// - Lưu ý          : Trả về cùng cấu trúc 6 thuộc tính với MEMBER_COLOR_PALETTE
// --------------------------------------------------------------------------
export const generateGoldenAngleColor = (
  index = MEMBER_COLOR_PALETTE.length,
) => {
  const safeIndex = Math.max(
    MEMBER_COLOR_PALETTE.length,
    Math.abs(Number(index) || 0),
  );
  const step = safeIndex - MEMBER_COLOR_PALETTE.length;
  const hue = Math.round((step * GOLDEN_ANGLE + 78) % 360);

  // Luân phiên 3 tầng sắc độ/độ sáng cho từng bước nhảy để kể cả khi góc Hue
  // tiệm cận vòng trước, độ bão hòa và độ đậm nhạt vẫn tách biệt rõ rệt
  const tier = step % 3;
  const tierConfigs = [
    { sat: 68, bgLight: 90, borderLight: 68, dotLight: 34, textLight: 22 },
    { sat: 44, bgLight: 86, borderLight: 60, dotLight: 28, textLight: 18 },
    { sat: 86, bgLight: 95, borderLight: 76, dotLight: 44, textLight: 25 },
  ];
  const cfg = tierConfigs[tier];

  // Dải vàng-lục (45°..165°) có độ chói cảm quan cao nên cần hạ nhẹ độ sáng chữ & avatar
  const isBrightHue = hue >= 45 && hue <= 165;
  const safeAccentLight = isBrightHue
    ? Math.min(cfg.dotLight, 31)
    : cfg.dotLight;
  const safeTextLight = isBrightHue
    ? Math.min(cfg.textLight, 20)
    : cfg.textLight;

  const accentColor = `hsl(${hue}, ${cfg.sat}%, ${safeAccentLight}%)`;
  return {
    bg: `hsl(${hue}, ${cfg.sat}%, ${cfg.bgLight}%)`,
    text: `hsl(${hue}, ${Math.min(cfg.sat + 6, 88)}%, ${safeTextLight}%)`,
    border: `hsl(${hue}, ${Math.max(cfg.sat - 10, 44)}%, ${cfg.borderLight}%)`,
    dot: accentColor,
    avatarBg: accentColor,
    avatarText: "#ffffff",
  };
};

export const getMemberColor = (userId, colorMap) => {
  if (colorMap && userId != null) {
    const mapped = colorMap[String(userId)];
    if (mapped) return mapped;
  }
  const numericId = Math.abs(Number(userId) || 0);
  // Nếu bảng màu đang hoạt động đã có thành viên nhưng không chứa userId này (thành viên đã rời),
  // sinh màu ở dải Góc Vàng để không trùng màu với 10 thành viên đầu của dự án
  const hasActiveColorMap = Boolean(
    colorMap && Object.keys(colorMap).length > 0,
  );
  if (hasActiveColorMap || numericId >= MEMBER_COLOR_PALETTE.length) {
    return generateGoldenAngleColor(MEMBER_COLOR_PALETTE.length + numericId);
  }
  return MEMBER_COLOR_PALETTE[numericId];
};

export const buildMemberColorMap = (members = []) => {
  if (!Array.isArray(members) || members.length === 0) return {};
  const map = {};
  let slotIndex = 0;
  members.forEach((member) => {
    const uid = member?.user_id ?? member?.id;
    if (uid == null) return;
    const key = String(uid);
    if (map[key]) return;
    // 10 thành viên đầu lấy từ bảng màu cố định; từ người thứ 11 trở đi sinh bằng Góc Vàng HSL
    map[key] =
      slotIndex < MEMBER_COLOR_PALETTE.length
        ? MEMBER_COLOR_PALETTE[slotIndex]
        : generateGoldenAngleColor(slotIndex);
    slotIndex += 1;
  });
  return map;
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Khử trùng tên thành viên tự động (Display Name Disambiguation)
// - Cách hoạt động :
//   1. Đếm số lần xuất hiện của từng tên hiển thị (không phân biệt hoa/thường) trong dự án.
//   2. Nếu một tên chỉ xuất hiện 1 lần: giữ nguyên user_name gọn gàng.
//   3. Nếu có từ 2 thành viên trở lên trùng tên: gắn thêm phần tiền tố email (trước @)
//      dạng "Tên (tiền_tố_email)"; nếu tiền tố email cũng trùng thì hiển thị đầy đủ email.
// - Lưu ý          : Áp dụng nhất quán trên Workload bar, thẻ Kanban, form giao việc, Subtask và Comment
// --------------------------------------------------------------------------
export const buildMemberDisplayNameMap = (members = []) => {
  if (!Array.isArray(members) || members.length === 0) return {};

  const uniqueMembers = [];
  const seenIds = new Set();
  const nameCounts = {};
  const namePrefixCounts = {};

  members.forEach((member) => {
    const uid = member?.user_id ?? member?.id;
    if (uid == null) return;
    const key = String(uid);
    if (seenIds.has(key)) return;
    seenIds.add(key);

    const rawName =
      String(member?.user_name || "").trim() || `Thành viên #${key}`;
    const normName = rawName.toLowerCase();
    const rawEmail = String(member?.email || "").trim();
    const emailPrefix = rawEmail.includes("@")
      ? rawEmail.split("@")[0].trim()
      : rawEmail;
    const normPrefixKey = `${normName}::${emailPrefix.toLowerCase()}`;

    nameCounts[normName] = (nameCounts[normName] || 0) + 1;
    if (emailPrefix) {
      namePrefixCounts[normPrefixKey] =
        (namePrefixCounts[normPrefixKey] || 0) + 1;
    }

    uniqueMembers.push({
      key,
      rawName,
      normName,
      rawEmail,
      emailPrefix,
      normPrefixKey,
    });
  });

  const map = {};
  uniqueMembers.forEach(
    ({ key, rawName, normName, rawEmail, emailPrefix, normPrefixKey }) => {
      if ((nameCounts[normName] || 0) <= 1) {
        map[key] = rawName;
        return;
      }
      if (rawEmail && (namePrefixCounts[normPrefixKey] || 0) > 1) {
        // Trường hợp hiếm: vừa trùng tên vừa trùng phần trước @ của email -> hiển thị cả email
        map[key] = `${rawName} (${rawEmail})`;
        return;
      }
      if (emailPrefix) {
        map[key] = `${rawName} (${emailPrefix})`;
        return;
      }
      map[key] = `${rawName} (#${key})`;
    },
  );

  return map;
};

export const getMemberDisplayName = (
  memberOrId,
  displayNameMap,
  fallbackName = "",
) => {
  const isObject = typeof memberOrId === "object" && memberOrId !== null;
  const uid = isObject ? (memberOrId.user_id ?? memberOrId.id) : memberOrId;
  if (displayNameMap && uid != null) {
    const mapped = displayNameMap[String(uid)];
    if (mapped) return mapped;
  }
  if (isObject && memberOrId.user_name) {
    return memberOrId.user_name;
  }
  return fallbackName || "Thành viên";
};

export const getMemberInitials = (name) => {
  // Bỏ phần phân biệt email trong ngoặc đơn (nếu có) trước khi lấy chữ cái đầu
  const cleanName = String(name || "").replace(/\s*\([^)]*\)\s*$/, "");
  const parts = cleanName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "TV";
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};
