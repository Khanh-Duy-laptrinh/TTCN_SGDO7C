import "./Badge.css";
const Badge = ({
  variant = "neutral",
  children,
  icon,
  size = "sm",
  pulse = false
}) => {
  return <span className={`badge badge-${size} badge-${variant}`}>
      {pulse && <span
    className={`badge-dot ${variant === "processing" ? "badge-dot-processing" : variant === "success" ? "badge-dot-success" : variant === "error" ? "badge-dot-error" : "badge-dot-warning"}`}
  />}
      {icon && <span className="material-symbols-outlined badge-icon">{icon}</span>}
      <span>{children}</span>
    </span>;
};
export {
  Badge
};
