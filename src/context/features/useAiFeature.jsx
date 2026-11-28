import { useState } from "react";

export const useAiFeature = () => {
  const [isAiOpen, setAiOpen] = useState(false);
  const [isAiMaximized, setAiMaximized] = useState(false);
  const [isAiThinking, setIsAiThinking] = useState(false);
  const [aiContext, setAiContext] = useState(
    "Không gian nghiên cứu OpenResearch",
  );
  const [aiSuggestions, setAiSuggestions] = useState([
    "Tóm tắt các đóng góp cốt lõi của bài báo",
    "Gợi ý vị trí chèn trích dẫn phù hợp",
    "Kiểm tra trạng thái các tác vụ nền đang chạy",
  ]);
  const [aiMessages, setAiMessages] = useState([
    {
      id: "m1",
      sender: "ai",
      text: "Xin chào! Tôi là Trợ lý Nghiên cứu AI của OpenResearch. Tôi có thể hỗ trợ bạn tóm tắt bài báo, gợi ý trích dẫn chuẩn mực, rà soát văn phong bản thảo hoặc kiểm tra tiến trình tác vụ nền.",
      timestamp: "Vừa xong",
      suggestions: [
        "Tóm tắt các đóng góp cốt lõi của bài báo",
        "Gợi ý vị trí chèn trích dẫn phù hợp",
      ],
    },
  ]);

  const sendAiMessage = async (messageText) => {
    if (!messageText.trim()) return;

    setAiMessages((current) => [
      ...current,
      {
        id: `usr-${Date.now()}`,
        sender: "user",
        text: messageText,
        timestamp: "Vừa xong",
      },
    ]);
    setIsAiThinking(true);

    setTimeout(() => {
      const lowerText = messageText.toLowerCase();
      let reply = "";

      if (lowerText.includes("tóm tắt") || lowerText.includes("đóng góp")) {
        reply = `Dựa trên phân tích ngữ cảnh nghiên cứu:
1. **Vấn đề cốt lõi:** Giải quyết hạn chế xử lý tuần tự và phụ thuộc tầm xa của các mạng RNN/LSTM truyền thống.
2. **Đột phá đề xuất:** Ứng dụng hoàn toàn cơ chế Multi-Head Self-Attention, song song hóa tính toán tối đa trên GPU/TPU.
3. **Ý nghĩa thực nghiệm:** Rút ngắn thời gian huấn luyện xuống 3.5 ngày, cải thiện BLEU score vượt trội và đặt tiền đề cho toàn bộ các mô hình ngôn ngữ lớn (LLM).`;
      } else if (
        lowerText.includes("trích dẫn") ||
        lowerText.includes("chèn")
      ) {
        reply = `Gợi ý trích dẫn học thuật:
- Bạn nên bổ sung trích dẫn của Vaswani et al. (2017) [1] tại phần mô tả cơ chế Attention.
- Kết nối tới BERT (Devlin et al., 2019) [2] khi thảo luận về khả năng mã hóa ngữ cảnh hai chiều.
- Với dữ liệu tiếng Việt, hãy tham khảo nghiên cứu PhoBERT (Nguyen et al., 2020) để tăng tính ứng dụng bản địa.`;
      } else if (
        lowerText.includes("tác vụ") ||
        lowerText.includes("lỗi")
      ) {
        reply = `Tôi ghi nhận có 1 tác vụ thất bại do sự cố mạng ngoại vi (IEEE Xplore timeout). Các tác vụ trích xuất PDF và sinh tóm tắt vẫn đang chạy ổn định trong hàng đợi nền với tiến độ trên 60%.`;
      } else {
        reply = `Tôi đã tiếp nhận câu hỏi của bạn về "${messageText}". Trong ngữ cảnh ${aiContext}, hệ thống ghi nhận các luận điểm này hoàn toàn phù hợp với cấu trúc bài báo khoa học chuẩn mực. Bạn có muốn tôi lập dàn ý chi tiết hoặc chuẩn hóa định dạng trích dẫn không?`;
      }

      setAiMessages((current) => [
        ...current,
        {
          id: `ai-${Date.now()}`,
          sender: "ai",
          text: reply,
          timestamp: "Vừa xong",
        },
      ]);
      setIsAiThinking(false);
    }, 700);
  };

  return {
    isAiOpen,
    setAiOpen,
    isAiMaximized,
    setAiMaximized,
    aiMessages,
    aiContext,
    setAiContext,
    sendAiMessage,
    aiSuggestions,
    setAiSuggestions,
    isAiThinking,
  };
};
