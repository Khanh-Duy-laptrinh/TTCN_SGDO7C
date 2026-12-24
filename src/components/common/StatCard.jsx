// Thống kê số liệu kpi 4 ô số to nằm hàng ngang ở trên cùng trang dashboard

import "./StatCard.css";
const StatCard = ({
  title,
  value,
  subtitle,
  icon,
  iconColor = "#475569",
  iconBg = "#f1f5f9",
  valueColor = "#0f172a",
  badge,
  onClick,
}) => {
  const iconColorStyle = iconColor.startsWith("#") ? { color: iconColor } : undefined;
  const iconBgStyle = iconBg.startsWith("#") ? { backgroundColor: iconBg } : undefined;
  const isInteractive = typeof onClick === "function";

  const handleKeyDown = (e) => {
    if (!isInteractive) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onClick();
    }
  };

  return (
    <div
      className={`stat-card ${isInteractive ? "stat-card-clickable" : ""}`}
      onClick={isInteractive ? onClick : undefined}
      onKeyDown={isInteractive ? handleKeyDown : undefined}
      role={isInteractive ? "button" : undefined}
      tabIndex={isInteractive ? 0 : undefined}
    >
      <div className="stat-card-content">
        <div className="stat-card-heading">
          <span className="stat-card-title">{title}</span>
          {badge}
        </div>
        <div
    className="stat-card-value"
    style={valueColor.startsWith("#") ? { color: valueColor } : undefined}
  >
          {value}
        </div>
        {subtitle && <p className="stat-card-subtitle">{subtitle}</p>}
      </div>
      <div className="stat-card-icon" style={{ ...iconBgStyle, ...iconColorStyle }}>
        <span className="material-symbols-outlined stat-card-icon-symbol">{icon}</span>
      </div>
    </div>
  );
};
export {
  StatCard
};
