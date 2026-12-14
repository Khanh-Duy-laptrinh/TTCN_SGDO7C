import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { useApp } from "../../context/AppContext";
import "./Modal.css";
import "./ProjectReferenceMindmapModal.css";

const BRANCH_PALETTE = [
  "#5138d6",
  "#0284c7",
  "#059669",
  "#d97706",
  "#dc2626",
  "#7c3aed",
];

const THEME_COLOR_MAP = {
  indigo: "#5138d6",
  sky: "#0284c7",
  emerald: "#059669",
  amber: "#d97706",
  rose: "#dc2626",
  violet: "#7c3aed",
};

const resolveBranchHexColor = (themeColor, index) => {
  const clean = String(themeColor || "").trim().toLowerCase();
  if (clean.startsWith("#")) return clean;
  if (THEME_COLOR_MAP[clean]) return THEME_COLOR_MAP[clean];
  return BRANCH_PALETTE[index % BRANCH_PALETTE.length];
};

// Chia chuỗi tiếng Việt thành nhiều dòng an toàn theo ký tự Unicode để vẽ trên SVG
const wrapSvgTextLines = (text, maxChars = 34, maxLines = 2) => {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines = [];
  let current = "";
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (Array.from(candidate).length <= maxChars || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(" ");
        const chars = Array.from(rest);
        lines.push(
          chars.length > maxChars
            ? `${chars.slice(0, maxChars - 1).join("")}…`
            : rest,
        );
        return lines;
      }
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Tính toán tọa độ cây ngang (Horizontal Mindmap Layout) không cần thư viện ngoài
// - Cách hoạt động : Xếp Root (trái) -> Branches (giữa) -> Paper Leaves (phải)
//                    theo tổng chiều cao từng nhánh để không bao giờ chồng chéo node
// - Lưu ý          : Hỗ trợ thu gọn từng nhánh (collapsedMap) hoặc mở toàn bộ khi in PDF
// --------------------------------------------------------------------------
const computeMindmapLayout = (data, collapsedMap = {}) => {
  const branches = Array.isArray(data?.branches) ? data.branches : [];
  const rootW = 240;
  const rootH = 98;
  const branchW = 232;
  const branchH = 66;
  const leafW = 310;
  const leafH = 64;
  const padX = 36;
  const padY = 34;
  const colGap1 = 88;
  const colGap2 = 88;
  const leafGapY = 16;
  const branchGapY = 28;

  const rootX = padX;
  const branchX = rootX + rootW + colGap1;
  const leafX = branchX + branchW + colGap2;

  const branchLayouts = [];
  let cursorY = padY;

  branches.forEach((branch, idx) => {
    const bid = branch.id || `branch-${idx + 1}`;
    const color = resolveBranchHexColor(branch.theme_color, idx);
    const isCollapsed = Boolean(collapsedMap[bid]);
    const nodes = Array.isArray(branch.nodes) ? branch.nodes : [];
    const visibleNodes = isCollapsed ? [] : nodes;

    const leavesBlockH =
      visibleNodes.length > 0
        ? visibleNodes.length * leafH + (visibleNodes.length - 1) * leafGapY
        : branchH;
    const blockH = Math.max(branchH, leavesBlockH);
    const branchCenterY = cursorY + blockH / 2;
    const branchY = branchCenterY - branchH / 2;

    const leavesTop = cursorY + (blockH - leavesBlockH) / 2;
    const leafItems = visibleNodes.map((node, nIdx) => {
      const ly = leavesTop + nIdx * (leafH + leafGapY);
      return {
        node,
        x: leafX,
        y: ly,
        w: leafW,
        h: leafH,
        centerY: ly + leafH / 2,
      };
    });

    branchLayouts.push({
      id: bid,
      branch,
      color,
      isCollapsed,
      totalNodes: nodes.length,
      x: branchX,
      y: branchY,
      w: branchW,
      h: branchH,
      centerY: branchCenterY,
      leaves: leafItems,
    });

    cursorY += blockH + branchGapY;
  });

  const contentHeight = Math.max(460, cursorY - branchGapY + padY);
  const rootY =
    branchLayouts.length > 0
      ? (branchLayouts[0].centerY +
          branchLayouts[branchLayouts.length - 1].centerY) /
          2 -
        rootH / 2
      : contentHeight / 2 - rootH / 2;

  const width = leafX + leafW + padX;
  return {
    width,
    height: contentHeight,
    root: {
      x: rootX,
      y: rootY,
      w: rootW,
      h: rootH,
      centerY: rootY + rootH / 2,
    },
    branches: branchLayouts,
  };
};

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Modal Sơ đồ Mindmap AI Tài liệu Tham khảo (3A)
// - Cách hoạt động : Hiển thị cây tri thức 3 tầng sinh từ Gemini (đã đối chiếu doc_id
//                    trong MySQL), hỗ trợ Zoom/Pan, thu gọn nhánh, Inspector tài liệu,
//                    tải tệp SVG và in/xuất PDF khổ A4 ngang qua Portal tách biệt
// - Lưu ý          : Không dùng thư viện vẽ đồ thị bên thứ ba (thuần React + SVG)
// --------------------------------------------------------------------------
export const ProjectReferenceMindmapModal = () => {
  const navigate = useNavigate();
  const {
    mindmapModalOpen,
    mindmapLoading,
    mindmapError,
    mindmapData,
    mindmapProjectInfo,
    regenerateProjectMindmap,
    closeProjectMindmapModal,
    openPaperSummaryPdfModal,
  } = useApp();

  const [collapsedBranches, setCollapsedBranches] = useState({});
  const [selectedItem, setSelectedItem] = useState(null); // { type: 'branch'|'paper', branch, color, node? }
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  const canvasRef = useRef(null);
  const svgPrintRef = useRef(null);
  const dragOriginRef = useRef(null);
  const printCleanupTimerRef = useRef(null);

  useEffect(() => {
    if (!mindmapModalOpen) return;
    setCollapsedBranches({});
    setSelectedItem(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [mindmapModalOpen, mindmapData?.generated_at]);

  useEffect(() => {
    const cleanupPrint = () => {
      document.body.classList.remove("printing-project-mindmap");
      document.getElementById("openresearch-mindmap-page-style")?.remove();
      if (printCleanupTimerRef.current) {
        clearTimeout(printCleanupTimerRef.current);
        printCleanupTimerRef.current = null;
      }
    };
    window.addEventListener("afterprint", cleanupPrint);
    return () => {
      window.removeEventListener("afterprint", cleanupPrint);
      cleanupPrint();
    };
  }, []);

  const layout = useMemo(
    () => (mindmapData ? computeMindmapLayout(mindmapData, collapsedBranches) : null),
    [mindmapData, collapsedBranches],
  );

  // Layout mở rộng toàn phần phục vụ tải file SVG & xuất PDF Landscape sạch
  const fullLayout = useMemo(
    () => (mindmapData ? computeMindmapLayout(mindmapData, {}) : null),
    [mindmapData],
  );

  if (!mindmapModalOpen) return null;

  const projectId = mindmapData?.project_id || mindmapProjectInfo?.id;
  const projectCode = mindmapData?.project_code || mindmapProjectInfo?.code || "";

  const handleToggleBranchCollapse = (branchId) => {
    setCollapsedBranches((prev) => ({
      ...prev,
      [branchId]: !prev[branchId],
    }));
  };

  const handleZoomDelta = (delta) => {
    setZoom((prev) => Math.min(2.2, Math.max(0.45, Number((prev + delta).toFixed(2)))));
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handleMouseDown = (e) => {
    if (e.target.closest(".mindmap-node-group") || e.target.closest(".mindmap-zoom-controls")) {
      return;
    }
    setIsDragging(true);
    dragOriginRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      originX: pan.x,
      originY: pan.y,
    };
  };

  const handleMouseMove = (e) => {
    if (!isDragging || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.startX;
    const dy = e.clientY - dragOriginRef.current.startY;
    setPan({
      x: dragOriginRef.current.originX + dx,
      y: dragOriginRef.current.originY + dy,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    dragOriginRef.current = null;
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 0.1 : -0.1;
    handleZoomDelta(factor);
  };

  const handleDownloadSvg = () => {
    if (!svgPrintRef.current) return;
    const serializer = new XMLSerializer();
    let svgText = serializer.serializeToString(svgPrintRef.current);
    if (!svgText.includes('xmlns="http://www.w3.org/2000/svg"')) {
      svgText = svgText.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${svgText}`], {
      type: "image/svg+xml;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `mindmap_${projectCode || `project_${projectId || "ref"}`}.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePrintPdf = () => {
    // Tiêm động quy tắc @page landscape tạm thời để thắng rule @page A4 mặc định của ManuscriptEditorPage
    let styleEl = document.getElementById("openresearch-mindmap-page-style");
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "openresearch-mindmap-page-style";
      styleEl.textContent =
        "@media print { @page { size: A4 landscape !important; margin: 8mm !important; } }";
      document.head.appendChild(styleEl);
    }
    document.body.classList.add("printing-project-mindmap");
    if (printCleanupTimerRef.current) {
      clearTimeout(printCleanupTimerRef.current);
    }
    printCleanupTimerRef.current = setTimeout(() => {
      document.body.classList.remove("printing-project-mindmap");
      document.getElementById("openresearch-mindmap-page-style")?.remove();
    }, 3000);
    window.print();
  };

  const renderSvgTree = (targetLayout, { interactive = true, refObj = null } = {}) => {
    if (!targetLayout || !mindmapData) return null;
    const rootLines = wrapSvgTextLines(
      mindmapData.central_topic || mindmapData.project_name || "Chủ đề nghiên cứu",
      24,
      3,
    );

    const viewBox = interactive
      ? undefined
      : `0 0 ${targetLayout.width} ${targetLayout.height}`;

    return (
      <svg
        ref={refObj}
        className={interactive ? "mindmap-svg" : undefined}
        viewBox={viewBox}
        width={interactive ? undefined : targetLayout.width}
        height={interactive ? undefined : targetLayout.height}
        style={{ fontFamily: "Inter, Segoe UI, Arial, sans-serif" }}
      >
        <g
          transform={
            interactive
              ? `translate(${pan.x}, ${pan.y}) scale(${zoom})`
              : undefined
          }
        >
          {/* Đường nối Root -> Branches -> Paper Leaves */}
          {targetLayout.branches.map((br) => {
            const x1 = targetLayout.root.x + targetLayout.root.w;
            const y1 = targetLayout.root.centerY;
            const x2 = br.x;
            const y2 = br.centerY;
            const cx1 = x1 + (x2 - x1) * 0.48;
            const cx2 = x2 - (x2 - x1) * 0.48;

            return (
              <g key={`edges-${br.id}`}>
                <path
                  d={`M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={br.color}
                  strokeWidth="2.4"
                  strokeOpacity="0.65"
                />
                {br.leaves.map((leaf) => {
                  const lx1 = br.x + br.w;
                  const ly1 = br.centerY;
                  const lx2 = leaf.x;
                  const ly2 = leaf.centerY;
                  const lcx1 = lx1 + (lx2 - lx1) * 0.5;
                  const lcx2 = lx2 - (lx2 - lx1) * 0.5;
                  return (
                    <path
                      key={`edge-${br.id}-${leaf.node.doc_id}`}
                      d={`M ${lx1} ${ly1} C ${lcx1} ${ly1}, ${lcx2} ${ly2}, ${lx2} ${ly2}`}
                      fill="none"
                      stroke={br.color}
                      strokeWidth="1.6"
                      strokeOpacity="0.45"
                    />
                  );
                })}
              </g>
            );
          })}

          {/* Root Node */}
          <g
            transform={`translate(${targetLayout.root.x}, ${targetLayout.root.y})`}
          >
            <rect
              width={targetLayout.root.w}
              height={targetLayout.root.h}
              rx="14"
              fill="#5138d6"
              stroke="#3724a8"
              strokeWidth="1.5"
            />
            <text
              x={targetLayout.root.w / 2}
              y="22"
              textAnchor="middle"
              fill="#c7d2fe"
              fontSize="10"
              fontWeight="700"
            >
              {`${projectCode ? `${projectCode} • ` : ""}${mindmapData.doc_count || 0} TÀI LIỆU`}
            </text>
            {rootLines.map((line, i) => (
              <text
                key={`root-line-${i}`}
                x={targetLayout.root.w / 2}
                y={42 + i * 17}
                textAnchor="middle"
                fill="#ffffff"
                fontSize="13.5"
                fontWeight="700"
              >
                {line}
              </text>
            ))}
          </g>

          {/* Branches & Leaf Papers */}
          {targetLayout.branches.map((br) => {
            const titleLines = wrapSvgTextLines(br.branch.title, 26, 2);
            const isBranchSelected =
              selectedItem?.type === "branch" && selectedItem.branch?.id === br.id;

            return (
              <g key={`branch-group-${br.id}`}>
                <g
                  className={interactive ? "mindmap-node-group" : undefined}
                  transform={`translate(${br.x}, ${br.y})`}
                  onClick={
                    interactive
                      ? () => {
                          handleToggleBranchCollapse(br.id);
                          setSelectedItem({
                            type: "branch",
                            branch: br.branch,
                            color: br.color,
                          });
                        }
                      : undefined
                  }
                >
                  <rect
                    width={br.w}
                    height={br.h}
                    rx="11"
                    fill="#ffffff"
                    stroke={isBranchSelected ? br.color : "#cbd5e1"}
                    strokeWidth={isBranchSelected ? "2.4" : "1.5"}
                  />
                  <rect
                    x="0"
                    y="0"
                    width="7"
                    height={br.h}
                    rx="4"
                    fill={br.color}
                  />
                  {titleLines.map((line, idx) => (
                    <text
                      key={`br-t-${idx}`}
                      x="18"
                      y={titleLines.length === 1 ? 29 : 23 + idx * 15}
                      fill="#0f172a"
                      fontSize="12.5"
                      fontWeight="700"
                    >
                      {line}
                    </text>
                  ))}
                  <text x="18" y="53" fill="#64748b" fontSize="10.5" fontWeight="600">
                    {`${br.totalNodes} bài báo${interactive ? (br.isCollapsed ? " • Bấm để mở" : " • Bấm để thu") : ""}`}
                  </text>
                </g>

                {br.leaves.map((leaf) => {
                  const p = leaf.node;
                  const leafLines = wrapSvgTextLines(p.label || p.title, 36, 2);
                  const isLeafSelected =
                    selectedItem?.type === "paper" &&
                    Number(selectedItem.node?.doc_id) === Number(p.doc_id);
                  const metaParts = [
                    p.publication_year ? String(p.publication_year) : "",
                    p.has_full_text ? "Toàn văn RAG" : "Abstract",
                  ].filter(Boolean);

                  return (
                    <g
                      key={`leaf-${br.id}-${p.doc_id}`}
                      className={interactive ? "mindmap-node-group" : undefined}
                      transform={`translate(${leaf.x}, ${leaf.y})`}
                      onClick={
                        interactive
                          ? () =>
                              setSelectedItem({
                                type: "paper",
                                branch: br.branch,
                                color: br.color,
                                node: p,
                              })
                          : undefined
                      }
                    >
                      <rect
                        className={interactive ? "mindmap-leaf-rect" : undefined}
                        width={leaf.w}
                        height={leaf.h}
                        rx="9"
                        fill={isLeafSelected ? "#f5f3ff" : "#ffffff"}
                        stroke={isLeafSelected ? "#5138d6" : "#dbe2ec"}
                        strokeWidth={isLeafSelected ? "2" : "1.2"}
                      />
                      <circle cx="14" cy={leaf.h / 2} r="4" fill={br.color} />
                      {leafLines.map((line, lIdx) => (
                        <text
                          key={`leaf-l-${lIdx}`}
                          x="26"
                          y={leafLines.length === 1 ? 27 : 21 + lIdx * 15}
                          fill="#1e293b"
                          fontSize="11.5"
                          fontWeight="600"
                        >
                          {line}
                        </text>
                      ))}
                      <text x="26" y="52" fill="#64748b" fontSize="10">
                        {metaParts.join(" • ")}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </g>
      </svg>
    );
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-mindmap-title"
        className="modal-overlay"
      >
        <div className="modal-card mindmap-modal-card">
          <div className="modal-header">
            <div className="modal-header-copy modal-header-copy-md">
              <div className="modal-header-icon modal-header-icon-md">
                <span className="material-symbols-outlined modal-header-icon-symbol">
                  account_tree
                </span>
              </div>
              <div>
                <h3 id="modal-mindmap-title" className="modal-title">
                  Sơ đồ Mindmap Tri thức Tài liệu
                </h3>
                <p className="modal-subtitle">
                  {projectCode ? `${projectCode} — ` : ""}
                  {mindmapData?.project_name || mindmapProjectInfo?.name || "Dự án nghiên cứu"}
                  {mindmapData ? ` • ${mindmapData.doc_count} tài liệu khả dụng` : ""}
                </p>
              </div>
            </div>

            <div className="mindmap-header-actions">
              <button
                type="button"
                onClick={regenerateProjectMindmap}
                disabled={mindmapLoading}
                className="mindmap-action-btn"
                title="Yêu cầu AI phân tích và phân cụm lại theo kho tài liệu hiện tại"
              >
                <span className="material-symbols-outlined">refresh</span>
                <span>Phân tích lại</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadSvg}
                disabled={mindmapLoading || !mindmapData}
                className="mindmap-action-btn"
              >
                <span className="material-symbols-outlined">download</span>
                <span>Tải SVG</span>
              </button>
              <button
                type="button"
                onClick={handlePrintPdf}
                disabled={mindmapLoading || !mindmapData}
                className="mindmap-action-btn primary"
              >
                <span className="material-symbols-outlined">picture_as_pdf</span>
                <span>Xuất PDF Sơ đồ</span>
              </button>
              <button
                type="button"
                onClick={closeProjectMindmapModal}
                className="modal-close"
                aria-label="Đóng"
              >
                <span className="material-symbols-outlined modal-close-symbol">
                  close
                </span>
              </button>
            </div>
          </div>

          <div className="mindmap-body">
            {mindmapLoading ? (
              <div className="mindmap-state-box">
                <span
                  className="material-symbols-outlined mindmap-spin"
                  style={{ fontSize: "38px", color: "#5138d6" }}
                >
                  progress_activity
                </span>
                <strong>AI đang đọc và phân cụm kho tài liệu dự án...</strong>
                <span style={{ fontSize: "12.5px" }}>
                  Tự động phân nhóm chủ đề, trích insight từng bài và phát hiện khoảng trống nghiên cứu.
                </span>
              </div>
            ) : mindmapError ? (
              <div className="mindmap-state-box">
                <span
                  className="material-symbols-outlined"
                  style={{ fontSize: "40px", color: "#dc2626" }}
                >
                  error
                </span>
                <strong style={{ color: "#b91c1c" }}>{mindmapError}</strong>
                <button
                  type="button"
                  onClick={regenerateProjectMindmap}
                  className="mindmap-action-btn primary"
                >
                  Thử phân tích lại
                </button>
              </div>
            ) : mindmapData && layout ? (
              <>
                <div className="mindmap-summary-strip">
                  <div className="mindmap-summary-copy">
                    <strong>Tổng quan AI: </strong>
                    {mindmapData.summary}
                  </div>
                  {Array.isArray(mindmapData.research_gaps) &&
                    mindmapData.research_gaps.length > 0 && (
                      <div className="mindmap-gaps-wrap">
                        {mindmapData.research_gaps.slice(0, 3).map((gap, i) => (
                          <span key={i} className="mindmap-gap-chip" title={gap}>
                            <span className="material-symbols-outlined" style={{ fontSize: "13px" }}>
                              lightbulb
                            </span>
                            <span>{gap}</span>
                          </span>
                        ))}
                      </div>
                    )}
                </div>

                <div className="mindmap-workspace">
                  <div
                    ref={canvasRef}
                    className={`mindmap-canvas-wrap ${isDragging ? "is-dragging" : ""}`}
                    onMouseDown={handleMouseDown}
                    onMouseMove={handleMouseMove}
                    onMouseUp={handleMouseUp}
                    onMouseLeave={handleMouseUp}
                    onWheel={handleWheel}
                  >
                    {renderSvgTree(layout, { interactive: true })}

                    <div className="mindmap-zoom-controls">
                      <button
                        type="button"
                        onClick={() => handleZoomDelta(-0.15)}
                        className="mindmap-zoom-btn"
                        title="Thu nhỏ"
                      >
                        −
                      </button>
                      <span className="mindmap-zoom-label">
                        {Math.round(zoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => handleZoomDelta(0.15)}
                        className="mindmap-zoom-btn"
                        title="Phóng to"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={handleResetView}
                        className="mindmap-zoom-btn"
                        title="Đặt lại góc nhìn 100%"
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: "16px" }}>
                          center_focus_strong
                        </span>
                      </button>
                    </div>

                    <div className="mindmap-hint-badge">
                      Kéo nền để di chuyển • Cuộn chuột để Zoom • Bấm nhánh để thu/mở • Bấm bài báo xem chi tiết
                    </div>
                  </div>

                  {selectedItem && (
                    <aside className="mindmap-inspector">
                      <div className="mindmap-inspector-head">
                        <span
                          className="mindmap-inspector-badge"
                          style={{
                            backgroundColor: "#eef2ff",
                            color: selectedItem.color || "#5138d6",
                          }}
                        >
                          {selectedItem.type === "branch"
                            ? "Nhánh chủ đề"
                            : selectedItem.branch?.title || "Tài liệu tham khảo"}
                        </span>
                        <button
                          type="button"
                          onClick={() => setSelectedItem(null)}
                          className="mindmap-zoom-btn"
                          title="Đóng chi tiết"
                        >
                          ×
                        </button>
                      </div>

                      {selectedItem.type === "branch" ? (
                        <>
                          <h4 className="mindmap-inspector-title">
                            {selectedItem.branch?.title}
                          </h4>
                          <p style={{ margin: 0, fontSize: "12.5px", lineHeight: 1.5, color: "#475569" }}>
                            {selectedItem.branch?.description ||
                              "Nhánh tài liệu được AI gom nhóm theo chủ đề tương đồng."}
                          </p>
                          <div className="mindmap-inspector-meta">
                            <span>
                              Số lượng: <strong>{(selectedItem.branch?.nodes || []).length} bài báo</strong>
                            </span>
                          </div>
                        </>
                      ) : (
                        <>
                          <h4 className="mindmap-inspector-title">
                            {selectedItem.node?.title}
                          </h4>
                          <div className="mindmap-inspector-meta">
                            {selectedItem.node?.authors && (
                              <span>
                                <strong>Tác giả:</strong> {selectedItem.node.authors}
                              </span>
                            )}
                            <span>
                              <strong>Xuất bản:</strong>{" "}
                              {selectedItem.node?.publication_year || "Không rõ năm"}
                              {selectedItem.node?.venue ? ` • ${selectedItem.node.venue}` : ""}
                            </span>
                            {selectedItem.node?.doi && (
                              <span>
                                <strong>DOI:</strong> {selectedItem.node.doi}
                              </span>
                            )}
                          </div>

                          {selectedItem.node?.key_insight && (
                            <div className="mindmap-inspector-insight">
                              <strong>Điểm nhấn AI trích xuất</strong>
                              {selectedItem.node.key_insight}
                            </div>
                          )}

                          <div className="mindmap-inspector-actions">
                            <button
                              type="button"
                              onClick={() => {
                                const docId = selectedItem.node?.doc_id;
                                if (!docId) return;
                                closeProjectMindmapModal();
                                navigate(`/papers/${docId}`);
                              }}
                              className="mindmap-action-btn"
                              style={{ justifyContent: "center" }}
                            >
                              <span className="material-symbols-outlined">open_in_new</span>
                              <span>Xem trang chi tiết bài báo</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const node = selectedItem.node;
                                if (!node) return;
                                openPaperSummaryPdfModal(
                                  {
                                    researchDocumentId: node.doc_id,
                                    id: node.doc_id,
                                    title: node.title,
                                    authors: node.authors,
                                    year: node.publication_year,
                                    venue: node.venue,
                                    doi: node.doi,
                                  },
                                  { projectId },
                                );
                              }}
                              className="mindmap-action-btn primary"
                              style={{ justifyContent: "center" }}
                            >
                              <span className="material-symbols-outlined">picture_as_pdf</span>
                              <span>Xuất PDF Tóm tắt bài này</span>
                            </button>
                          </div>
                        </>
                      )}
                    </aside>
                  )}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {/* Bản SVG & Chú thích A4 ngang cho Tải SVG và Xuất PDF */}
      {mindmapData &&
        fullLayout &&
        createPortal(
          <div className="mindmap-print-portal" aria-hidden="true">
            <div className="mindmap-print-head">
              <h1>
                Sơ đồ Mindmap Tài liệu Tham khảo: {mindmapData.central_topic}
              </h1>
              <p>
                Dự án: {projectCode ? `${projectCode} — ` : ""}
                {mindmapData.project_name} • {mindmapData.doc_count} tài liệu •{" "}
                {mindmapData.summary}
              </p>
            </div>
            <div className="mindmap-print-svg-box">
              {renderSvgTree(fullLayout, { interactive: false, refObj: svgPrintRef })}
            </div>
            {Array.isArray(mindmapData.research_gaps) &&
              mindmapData.research_gaps.length > 0 && (
                <div className="mindmap-print-gaps">
                  <strong>Khoảng trống nghiên cứu gợi ý: </strong>
                  {mindmapData.research_gaps.join(" | ")}
                </div>
              )}
          </div>,
          document.body,
        )}
    </>
  );
};
