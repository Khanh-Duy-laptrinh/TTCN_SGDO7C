import { useApp } from "../../context/AppContext";
import "./Toast.css";
const Toast = () => {
  const { toast } = useApp();
  if (!toast) return null;
  const isSuccess = toast.type === "success" || !toast.type;
  const isError = toast.type === "error";
  return <div
    role="status"
    aria-live="polite"
    className="toast"
  >
      <div
    className={`toast-icon ${isSuccess ? "toast-icon-success" : isError ? "toast-icon-error" : "toast-icon-info"}`}
  >
        <span className="material-symbols-outlined toast-icon-symbol">
          {isSuccess ? "done" : isError ? "error" : "info"}
        </span>
      </div>
      <span className="toast-message">{toast.message}</span>
    </div>;
};
export {
  Toast
};
