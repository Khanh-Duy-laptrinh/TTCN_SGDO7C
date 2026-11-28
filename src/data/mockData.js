const initialUser = {
  id: "user-001",
  name: "Nguyễn Văn A",
  title: "Nghiên cứu sinh",
  institution: "Viện CNTT & ĐTVT",
  email: "nguyen.van.a@university.edu.vn",
  status: "ACTIVE",
  avatarText: "VA"
};
const initialProjects = [
  {
    id: "PRJ-2024-001",
    code: "PRJ-2024-001",
    name: "Ứng dụng Deep Learning trong Xử lý Ngôn ngữ Tự nhiên (NLP)",
    description: "Nghiên cứu các kiến trúc Transformer, cơ chế Self-Attention và ứng dụng thực tiễn trong bài toán dịch máy, phân loại văn bản tiếng Việt.",
    category: "Trí tuệ nhân tạo (AI)",
    status: "ACTIVE",
    statusLabel: "Đang tiến hành",
    createdAt: "2024-01-15",
    updatedAt: "2024-10-24",
    membersCount: 4,
    progress: 75,
    referencesCount: 12,
    manuscriptsCount: 2,
    paperIds: ["paper-001", "paper-002", "paper-003", "paper-004"]
  },
  {
    id: "PRJ-2024-002",
    code: "PRJ-2024-002",
    name: "Blockchain trong Quản lý Chuỗi Cung ứng Dược phẩm",
    description: "Ứng dụng hợp đồng thông minh (Smart Contracts) nhằm đảm bảo tính toàn vẹn và minh bạch truy xuất nguồn gốc dược phẩm.",
    category: "An toàn dữ liệu & Blockchain",
    status: "ACTIVE",
    statusLabel: "Đang tiến hành",
    createdAt: "2024-02-10",
    updatedAt: "2024-10-20",
    membersCount: 3,
    progress: 45,
    referencesCount: 8,
    manuscriptsCount: 1,
    paperIds: ["paper-005"]
  },
  {
    id: "PRJ-2024-003",
    code: "PRJ-2024-003",
    name: "Hệ thống RAG Y sinh & Phân tích Dữ liệu Gen",
    description: "Xây dựng đường ống truy xuất tăng cường (Retrieval-Augmented Generation) kết hợp với các cơ sở tri thức y sinh học NCBI.",
    category: "Y sinh & Tin sinh học",
    status: "ACTIVE",
    statusLabel: "Đang tiến hành",
    createdAt: "2024-03-05",
    updatedAt: "2024-10-22",
    membersCount: 5,
    progress: 60,
    referencesCount: 16,
    manuscriptsCount: 3,
    paperIds: ["paper-006", "paper-007"]
  },
  {
    id: "PRJ-2024-004",
    code: "PRJ-2024-004",
    name: "Hệ thống hỏi đáp tài liệu y khoa thông minh (RAG Y tế)",
    description: "Mô hình hóa tài liệu y khoa tiếng Việt phục vụ bác sĩ nội trú tra cứu hướng dẫn lâm sàng theo thời gian thực.",
    category: "Khoa học máy tính",
    status: "COMPLETED",
    statusLabel: "Hoàn thành",
    createdAt: "2023-11-01",
    updatedAt: "2024-09-18",
    membersCount: 2,
    progress: 100,
    referencesCount: 9,
    manuscriptsCount: 1,
    paperIds: ["paper-001", "paper-006"]
  }
];
const initialPapers = [
  {
    id: "paper-001",
    title: "Attention Is All You Need",
    authors: [
      { name: "Ashish Vaswani", affiliation: "Google Brain" },
      { name: "Noam Shazeer", affiliation: "Google Brain" },
      { name: "Niki Parmar", affiliation: "Google Research" },
      { name: "Jakob Uszkoreit", affiliation: "Google Research" },
      { name: "Llion Jones", affiliation: "Google Research" },
      { name: "Aidan N. Gomez", affiliation: "University of Toronto" },
      { name: "Łukasz Kaiser", affiliation: "Google Brain" },
      { name: "Illia Polosukhin", affiliation: "Google Research" }
    ],
    year: 2017,
    venue: "NeurIPS 2017 (Oral Presentation)",
    doi: "10.48550/arXiv.1706.03762",
    arxivId: "1706.03762",
    openAccess: true,
    abstract: `Các mô hình chuyển đổi chuỗi (sequence transduction) chủ đạo trước đây đều dựa trên mạng nơ-ron hồi quy (recurrent neural networks - RNN) hoặc mạng tích chập (convolutional neural networks - CNN) phức tạp kết hợp cùng bộ giải mã và mã hóa (encoder-decoder). Những cơ chế chú ý (attention mechanism) tốt nhất thường chỉ được sử dụng kèm với mạng hồi quy. Trong bài báo này, chúng tôi đề xuất một kiến trúc mạng mới mẻ và đơn giản mang tên Transformer, hoàn toàn dựa trên cơ chế tự chú ý (self-attention) mà loại bỏ triệt để cả đệ quy lẫn tích chập.

Các thử nghiệm trên hai tác vụ dịch máy cho thấy mô hình này vượt trội về chất lượng dịch thuật, đồng thời có khả năng tính toán song song cực đại và cần ít thời gian huấn luyện hơn đáng kể. Trên tập dữ liệu dịch máy WMT 2014 English-to-German, mô hình đạt điểm số 28.4 BLEU, cải thiện hơn 2 điểm BLEU so với các kết quả tốt nhất từng được ghi nhận. Trên tác vụ WMT 2014 English-to-French, kiến trúc đạt kỷ lục BLEU mới với 41.8 điểm sau khi huấn luyện chỉ trong 3.5 ngày trên 8 GPU, chỉ bằng một phần nhỏ chi phí huấn luyện so với các mô hình tốt nhất từ trước tới nay.`,
    aiSummary: {
      researchProblem: "Các kiến trúc mạng nơ-ron hồi quy (RNN, LSTM) tồn tại hạn chế lớn về tính tuần tự, cản trở việc xử lý song song và gặp khó khăn trong việc nắm bắt quan hệ ngữ cảnh phụ thuộc tầm xa (long-range dependencies).",
      methodology: "Đề xuất kiến trúc Transformer loại bỏ hoàn toàn đệ quy; sử dụng cơ chế Multi-Head Self-Attention và mã hóa vị trí (Positional Encoding) để mô hình hóa trực tiếp sự tương quan giữa tất cả các vị trí trong chuỗi dữ liệu.",
      practicalSignificance: "Đạt kết quả kỷ lục mới trên bài toán dịch máy WMT 2014 với chi phí huấn luyện thấp hơn đáng kể (3.5 ngày trên 8 GPU), đặt nền tảng kiến trúc tiên quyết cho các mô hình ngôn ngữ lớn (LLM) hiện đại."
    },
    bibtex: `@inproceedings{vaswani2017attention,
  author    = {Ashish Vaswani and Noam Shazeer and Niki Parmar and Jakob Uszkoreit and Llion Jones and Aidan N Gomez and {\\L}ukasz Kaiser and Illia Polosukhin},
  title     = {Attention is All You Need},
  booktitle = {Advances in Neural Information Processing Systems 30},
  pages     = {5998--6008},
  year      = {2017}
}`,
    pdfUrl: "https://arxiv.org/pdf/1706.03762.pdf",
    citationsCount: 115e3,
    projectIds: ["PRJ-2024-001", "PRJ-2024-004"],
    tags: ["Transformer", "Self-Attention", "NLP", "Deep Learning"],
    readStatus: "completed"
  },
  {
    id: "paper-002",
    title: "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
    authors: [
      { name: "Jacob Devlin", affiliation: "Google AI Language" },
      { name: "Ming-Wei Chang", affiliation: "Google AI Language" },
      { name: "Kenton Lee", affiliation: "Google AI Language" },
      { name: "Kristina Toutanova", affiliation: "Google AI Language" }
    ],
    year: 2019,
    venue: "NAACL-HLT 2019",
    doi: "10.48550/arXiv.1810.04805",
    arxivId: "1810.04805",
    openAccess: true,
    abstract: `Chúng tôi giới thiệu một mô hình biểu diễn ngôn ngữ mới mang tên BERT (Bidirectional Encoder Representations from Transformers). Không giống như các mô hình gần đây, BERT được thiết kế để tiền huấn luyện các biểu diễn hai chiều sâu sắc từ văn bản chưa gán nhãn bằng cách cùng lúc học ngữ cảnh từ cả hai phía trái và phải trong tất cả các tầng. Nhờ đó, mô hình tiền huấn luyện BERT có thể được tinh chỉnh (fine-tune) chỉ với một tầng đầu ra bổ sung để tạo ra các mô hình tiên tiến cho một loạt các tác vụ xử lý ngôn ngữ tự nhiên.`,
    aiSummary: {
      researchProblem: "Các mô hình tiền huấn luyện trước đây như OpenAI GPT bị giới hạn bởi tính một chiều (chỉ đọc từ trái sang phải), làm giảm khả năng nắm bắt ngữ cảnh hai chiều trong các tác vụ hiểu văn bản.",
      methodology: "Sử dụng mục tiêu Masked Language Model (MLM) để che ngẫu nhiên các token và dự đoán chúng dựa trên toàn bộ ngữ cảnh hai chiều, kết hợp tác vụ Next Sentence Prediction (NSP).",
      practicalSignificance: "Thiết lập kỷ lục mới trên 11 bài kiểm thử NLP chuẩn hóa bao gồm GLUE score 80.5% và SQuAD v1.1 F1 score 93.2%, định hình phương pháp học chuyển giao hiện đại."
    },
    bibtex: `@inproceedings{devlin2019bert,
  author    = {Jacob Devlin and Ming-Wei Chang and Kenton Lee and Kristina Toutanova},
  title     = {BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding},
  booktitle = {Proceedings of NAACL-HLT},
  pages     = {4171--4186},
  year      = {2019}
}`,
    pdfUrl: "https://arxiv.org/pdf/1810.04805.pdf",
    citationsCount: 92e3,
    projectIds: ["PRJ-2024-001"],
    tags: ["BERT", "NLP", "Pre-training", "Transfer Learning"],
    readStatus: "completed"
  },
  {
    id: "paper-003",
    title: "Exploring the Limits of Transfer Learning with a Unified Text-to-Text Transformer",
    authors: [
      { name: "Colin Raffel", affiliation: "Google" },
      { name: "Noam Shazeer", affiliation: "Google" },
      { name: "Adam Roberts", affiliation: "Google" },
      { name: "Katherine Lee", affiliation: "Google" },
      { name: "Sharan Narang", affiliation: "Google" },
      { name: "Michael Matena", affiliation: "Google" }
    ],
    year: 2020,
    venue: "Journal of Machine Learning Research (JMLR) 2020",
    doi: "10.5555/3455716.3455856",
    arxivId: "1910.10683",
    openAccess: true,
    abstract: `Học chuyển giao (Transfer learning) trong xử lý ngôn ngữ tự nhiên đã trở thành công cụ đắc lực. Chúng tôi khảo sát toàn diện bối cảnh bằng cách thống nhất mọi tác vụ xử lý ngôn ngữ sang dạng văn bản-sang-văn bản (text-to-text) và giới thiệu mô hình T5 cùng tập dữ liệu Colossal Clean Crawled Corpus (C4).`,
    aiSummary: {
      researchProblem: "Sự phân mảnh của các định dạng đầu vào và đầu ra giữa các bài toán phân loại, sinh văn bản, tóm tắt và hỏi đáp cản trở việc xây dựng một kiến trúc chuyển giao hợp nhất.",
      methodology: "Chuyển đổi toàn bộ tác vụ NLP sang dạng thống nhất văn bản sang văn bản (Text-to-Text Transformer - T5), huấn luyện mô hình lên tới 11 tỷ tham số trên tập C4.",
      practicalSignificance: "Đạt kết quả SOTA trên hàng chục bài toán benchmark, cung cấp bộ mã nguồn và mô hình chuẩn mực được áp dụng rộng rãi trong các hệ thống sinh sinh học."
    },
    bibtex: `@article{raffel2020t5,
  author    = {Colin Raffel and Noam Shazeer and Adam Roberts and Katherine Lee and Sharan Narang and Michael Matena and Yanqi Zhou and Wei Li and Peter J. Liu},
  title     = {Exploring the Limits of Transfer Learning with a Unified Text-to-Text Transformer},
  journal   = {Journal of Machine Learning Research},
  volume    = {21},
  number    = {140},
  pages     = {1--67},
  year      = {2020}
}`,
    pdfUrl: "https://arxiv.org/pdf/1910.10683.pdf",
    citationsCount: 24e3,
    projectIds: ["PRJ-2024-001"],
    tags: ["T5", "Transfer Learning", "Text-to-Text", "NLP"],
    readStatus: "reading"
  },
  {
    id: "paper-004",
    title: "PhoBERT: Pre-trained language models for Vietnamese",
    authors: [
      { name: "Dat Quoc Nguyen", affiliation: "VinAI Research" },
      { name: "Anh Tuan Nguyen", affiliation: "VinAI Research" }
    ],
    year: 2020,
    venue: "Findings of EMNLP 2020",
    doi: "10.18653/v1/2020.findings-emnlp.92",
    arxivId: "2003.00744",
    openAccess: true,
    abstract: `Chúng tôi công bố PhoBERT - các mô hình ngôn ngữ tiền huấn luyện RoBERTa đầu tiên dành riêng cho tiếng Việt. PhoBERT được huấn luyện trên kho ngữ liệu tiếng Việt quy mô 20GB và được kiểm chứng vượt trội trên các bài toán nhận dạng thực thể (NER), phân tích quan hệ phụ thuộc và gán nhãn từ loại.`,
    aiSummary: {
      researchProblem: "Tiếng Việt là ngôn ngữ đơn lập với ranh giới từ phức tạp (từ ghép nhiều âm tiết), các mô hình đa ngôn ngữ như mBERT thường gặp lỗi tách từ và hạn chế về độ biểu diễn ngữ nghĩa.",
      methodology: "Ứng dụng cấu trúc RoBERTa tiền huấn luyện trên 20GB văn bản tiếng Việt đã được phân đoạn từ chính xác ở mức âm tiết và từ ghép.",
      practicalSignificance: "Mô hình nền tảng chuẩn mực cho cộng đồng nghiên cứu NLP tiếng Việt, cải thiện đáng kể độ chính xác của các ứng dụng học máy trong nước."
    },
    bibtex: `@inproceedings{nguyen2020phobert,
  author    = {Dat Quoc Nguyen and Anh Tuan Nguyen},
  title     = {PhoBERT: Pre-trained language models for Vietnamese},
  booktitle = {Findings of the Association for Computational Linguistics: EMNLP 2020},
  pages     = {1037--1042},
  year      = {2020}
}`,
    pdfUrl: "https://arxiv.org/pdf/2003.00744.pdf",
    citationsCount: 3800,
    projectIds: ["PRJ-2024-001"],
    tags: ["PhoBERT", "Vietnamese NLP", "RoBERTa", "Representation"],
    readStatus: "unread"
  },
  {
    id: "paper-005",
    title: "Blockchain for Pharmaceutical Supply Chain Transparency and Verification",
    authors: [
      { name: "Elena Rostova", affiliation: "ETH Zurich" },
      { name: "Marcus Weber", affiliation: "University of Basel" }
    ],
    year: 2022,
    venue: "IEEE Transactions on Industrial Informatics",
    doi: "10.1109/TII.2022.3184920",
    openAccess: false,
    abstract: `Đề xuất kiến trúc sổ cái phân tán không cần tin cậy (trustless distributed ledger) ứng dụng trong việc giám sát nhiệt độ và truy vết nguồn gốc thuốc y tế có kiểm soát theo tiêu chuẩn GDP.`,
    aiSummary: {
      researchProblem: "Nạn thuốc giả và đứt gãy chuỗi lạnh trong lưu kho y tế gây tổn thất hàng tỷ USD và đe dọa sinh mạng người bệnh.",
      methodology: "Tích hợp cảm biến IoT và hợp đồng thông minh trên nền tảng Ethereum mở rộng qua rollups để xác thực tính toàn vẹn dữ liệu.",
      practicalSignificance: "Giảm 94% độ trễ xác thực lô thuốc tại cửa khẩu và phát hiện tức thời tình trạng vi phạm nhiệt độ bảo quản."
    },
    bibtex: `@article{rostova2022blockchain,
  author    = {Elena Rostova and Marcus Weber},
  title     = {Blockchain for Pharmaceutical Supply Chain Transparency and Verification},
  journal   = {IEEE Transactions on Industrial Informatics},
  year      = {2022}
}`,
    citationsCount: 1240,
    projectIds: ["PRJ-2024-002"],
    tags: ["Blockchain", "Healthcare", "Supply Chain", "Smart Contracts"],
    readStatus: "completed"
  },
  {
    id: "paper-006",
    title: "Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks",
    authors: [
      { name: "Patrick Lewis", affiliation: "Facebook AI Research" },
      { name: "Ethan Perez", affiliation: "NYU" },
      { name: "Aleksandra Piktus", affiliation: "FAIR" },
      { name: "Fabio Petroni", affiliation: "FAIR" }
    ],
    year: 2020,
    venue: "NeurIPS 2020",
    doi: "10.48550/arXiv.2005.11401",
    arxivId: "2005.11401",
    openAccess: true,
    abstract: `Các mô hình ngôn ngữ lớn lưu trữ kiến thức ẩn trong trọng số mạng nơ-ron nhưng gặp khó khăn trong việc cập nhật thông tin và tránh hiện tượng ảo giác (hallucination). Chúng tôi đề xuất mô hình RAG kết hợp mô hình sinh văn bản với bộ truy xuất dữ liệu ngoài (dense retrieval) qua vector embeddings.`,
    aiSummary: {
      researchProblem: "Hiện tượng ảo giác và tri thức lỗi thời trong các mô hình sinh văn bản thuần túy.",
      methodology: "Kết hợp mô hình sinh có điều kiện (BART) với bộ tìm kiếm ngữ nghĩa Dense Passage Retrieval (DPR) được huấn luyện đồng thời.",
      practicalSignificance: "Mở ra kỷ nguyên của hệ thống hỏi đáp chuyên sâu, cho phép bổ sung tài liệu mới vào bộ nhớ ngoài mà không cần huấn luyện lại toàn bộ mô hình."
    },
    bibtex: `@inproceedings{lewis2020rag,
  author    = {Patrick Lewis and Ethan Perez and Aleksandra Piktus and Fabio Petroni and Vladimir Karpukhin and Naman Goyal and Heinrich K{\\"u}ttler and Mike Lewis and Wen-tau Yih and Tim Rockt{\\"a}schel and Sebastian Riedel and Douwe Kiela},
  title     = {Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks},
  booktitle = {Advances in Neural Information Processing Systems 33},
  pages     = {9459--9474},
  year      = {2020}
}`,
    pdfUrl: "https://arxiv.org/pdf/2005.11401.pdf",
    citationsCount: 8900,
    projectIds: ["PRJ-2024-003", "PRJ-2024-004"],
    tags: ["RAG", "Dense Retrieval", "Knowledge Base", "NLP"],
    readStatus: "reading"
  },
  {
    id: "paper-007",
    title: "BioGPT: Generative Pre-trained Transformer for Biomedical Text Generation and Mining",
    authors: [
      { name: "Renqian Luo", affiliation: "Microsoft Research" },
      { name: "Luyu Sun", affiliation: "Microsoft Research" },
      { name: "Yingce Xia", affiliation: "Microsoft Research" },
      { name: "Tao Qin", affiliation: "Microsoft Research" }
    ],
    year: 2022,
    venue: "Briefings in Bioinformatics",
    doi: "10.1093/bib/bbac409",
    arxivId: "2210.10341",
    openAccess: true,
    abstract: `Mô hình ngôn ngữ sinh tạo chuyên sâu cho lĩnh vực y sinh được tiền huấn luyện trên 15 triệu tóm tắt bài báo PubMed, đạt điểm F1 44.98% trên bài toán trích xuất quan hệ thuốc-bệnh.`,
    aiSummary: {
      researchProblem: "Văn bản y sinh học chứa nhiều thuật ngữ chuyên biệt và quan hệ tương tác sinh hóa phức tạp mà các mô hình ngôn ngữ thông dụng không hiểu thấu đáo.",
      methodology: "Áp dụng kiến trúc GPT trên kho ngữ liệu 15 triệu abstract PubMed, tối ưu cho bài toán khai phá tri thức y học.",
      practicalSignificance: "Vượt qua hiệu năng của con người trên nhiều tiêu chí trích xuất quan hệ phân tử và trả lời câu hỏi y tế."
    },
    bibtex: `@article{luo2022biogpt,
  author    = {Renqian Luo and Luyu Sun and Yingce Xia and Tao Qin and Sheng Zhang and Hoifung Poon and Tie-Yan Liu},
  title     = {BioGPT: Generative Pre-trained Transformer for Biomedical Text Generation and Mining},
  journal   = {Briefings in Bioinformatics},
  year      = {2022}
}`,
    pdfUrl: "https://arxiv.org/pdf/2210.10341.pdf",
    citationsCount: 2100,
    projectIds: ["PRJ-2024-003"],
    tags: ["Bioinformatics", "PubMed", "Generative AI", "Medicine"],
    readStatus: "unread"
  },
  {
    id: "paper-008",
    title: "Deep Residual Learning for Image Recognition",
    authors: [
      { name: "Kaiming He", affiliation: "Microsoft Research" },
      { name: "Xiangyu Zhang", affiliation: "Microsoft Research" },
      { name: "Shaoqing Ren", affiliation: "Microsoft Research" },
      { name: "Jian Sun", affiliation: "Microsoft Research" }
    ],
    year: 2016,
    venue: "CVPR 2016 (Best Paper Award)",
    doi: "10.1109/CVPR.2016.90",
    arxivId: "1512.03385",
    openAccess: true,
    abstract: `Các mạng nơ-ron sâu hơn rất khó huấn luyện do vấn đề tiêu biến độ dốc (vanishing gradients). Chúng tôi giới thiệu khung học số dư (residual learning framework) giúp huấn luyện dễ dàng các mạng có độ sâu lên đến 152 tầng, giành giải nhất trong tất cả các hạng mục của cuộc thi ImageNet và COCO 2015.`,
    aiSummary: {
      researchProblem: "Hiện tượng suy giảm độ chính xác khi tăng độ sâu của mạng nơ-ron (degradation problem).",
      methodology: "Giới thiệu các kết nối tắt (shortcut/skip connections) cho phép dòng tín hiệu độ dốc truyền thẳng qua các khối dư mà không suy giảm.",
      practicalSignificance: "Kiến trúc nền tảng phổ quát cho toàn bộ thị giác máy tính và các mạng nơ-ron sâu hiện đại."
    },
    bibtex: `@inproceedings{he2016deep,
  author    = {Kaiming He and Xiangyu Zhang and Shaoqing Ren and Jian Sun},
  title     = {Deep Residual Learning for Image Recognition},
  booktitle = {Proceedings of the IEEE Conference on Computer Vision and Pattern Recognition},
  pages     = {770--778},
  year      = {2016}
}`,
    pdfUrl: "https://arxiv.org/pdf/1512.03385.pdf",
    citationsCount: 22e4,
    tags: ["Computer Vision", "ResNet", "Deep Learning"],
    readStatus: "completed"
  }
];
const initialManuscripts = [
  {
    id: "ms-001",
    title: "Ứng dụng Deep Learning trong Xử lý Ngôn ngữ Tự nhiên: Khảo sát và Phân tích",
    projectId: "PRJ-2024-001",
    projectName: "Ứng dụng Deep Learning trong Xử lý Ngôn ngữ Tự nhiên (NLP)",
    version: "v1.2",
    type: "Working Paper",
    wordCount: 3420,
    readingTime: "~12 phút",
    lastSaved: "Đã lưu tự động",
    content: `BẢN THẢO KHOA HỌC • OPENRESEARCH WORKING PAPER

Ứng dụng Deep Learning trong Xử lý Ngôn ngữ Tự nhiên: Khảo sát và Phân tích
Nguyễn Văn A1*, PGS.TS Lê Hoàng C1
1Viện Công nghệ Thông tin & Truyền thông, Đại học Bách Khoa Hà Nội

1. Giới thiệu
Trong thập kỷ qua, lĩnh vực Xử lý Ngôn ngữ Tự nhiên (NLP) đã chứng kiến sự chuyển dịch mang tính bước ngoặt từ các phương pháp dựa trên luật thống kê và mạng nơ-ron hồi quy tuần tự (RNN, LSTM) sang các kiến trúc học sâu dựa trên cơ chế tự chú ý (Self-Attention) [1]. Sự ra đời của kiến trúc Transformer không chỉ giải quyết triệt để vấn đề phụ thuộc xa trong chuỗi dữ liệu mà còn khai phóng năng lực tính toán song song quy mô lớn trên hệ thống phần cứng phân tán.

Nhờ khả năng mã hóa ngữ cảnh hai chiều một cách toàn diện, các mô hình ngôn ngữ tiền huấn luyện (Pre-trained Language Models) đã thiết lập các chuẩn mực hiệu năng vượt trội trên hầu hết các bộ benchmark chuẩn hóa như GLUE và SuperGLUE. Mô hình học chuyển giao kết hợp giữa tiền huấn luyện tự giám sát trên kho ngữ liệu khổng lồ và tinh chỉnh cho từng tác vụ chuyên biệt đã trở thành nền tảng chuẩn mực cho toàn bộ hệ sinh thái NLP hiện đại [2]. Đồng thời, sự phát triển này đặt ra các bài toán cấp bách về chi phí tài nguyên tính toán, tính minh bạch và độ tin cậy của tri thức được trích xuất.

Đáng chú ý, cơ chế chú ý phân bổ trọng số động theo từng vị trí token cho phép mạng nơ-ron mô hình hóa các mối liên kết ngữ nghĩa phức tạp ngay cả khi văn bản đầu vào dài hàng nghìn từ. Trong nghiên cứu này, chúng tôi tập trung khảo sát có hệ thống các bước tiến hóa kiến trúc, đánh giá phương pháp mở rộng quy mô (scaling laws), và đối sánh các giải pháp nén mô hình như chưng cất tri thức (Knowledge Distillation) và lượng tử hóa (Quantization).

2. Công trình liên quan
Nghiên cứu về mô hình hóa chuỗi ngôn ngữ trước kỷ nguyên Transformer phần lớn dựa vào mạng nơ-ron hồi quy có cổng (LSTM, GRU). Mặc dù các mô hình này nắm bắt được tính tuần tự tự nhiên của ngôn ngữ, sự suy giảm gradient theo thời gian tạo ra nút thắt cổ chai nghiêm trọng khi xử lý văn bản dài. Đột phá thực sự đến từ sự kết hợp của cơ chế multi-head self-attention với kiến trúc encoder-decoder thuần túy.`,
    citedPaperIds: ["paper-001", "paper-002"]
  }
];
const initialTasks = [
  {
    id: "task-001",
    name: "Thu thập bài báo: Blockchain trong Y tế",
    relatedProject: "Blockchain Dược phẩm",
    projectId: "PRJ-2024-002",
    type: "harvest",
    typeLabel: "Thu thập bài báo",
    status: "failed",
    statusLabel: "Thất bại",
    timestamp: "14:30 hôm nay",
    duration: "5 phút",
    errorReason: "Kết nối tới máy chủ lưu trữ IEEE Xplore quá hạn (Request timeout 504) hoặc yêu cầu quyền truy cập tổ chức.",
    details: "Tiến trình trích xuất siêu dữ liệu từ IEEE Xplore API bị ngắt quãng tại bản ghi #14 do giới hạn băng thông mạng."
  },
  {
    id: "task-002",
    name: "Trích xuất nội dung tài liệu PDF",
    relatedProject: "Ứng dụng Deep Learning trong NLP",
    projectId: "PRJ-2024-001",
    type: "extract",
    typeLabel: "Trích xuất tài liệu",
    status: "processing",
    statusLabel: "Đang xử lý",
    timestamp: "14:20 hôm nay",
    duration: "3 phút",
    progress: 68,
    details: "Đang nhận dạng ký tự quang học (OCR) và cấu trúc bảng số liệu từ file attention-is-all-you-need.pdf (Trang 8/15)."
  },
  {
    id: "task-003",
    name: "Tóm tắt bài báo: Attention Is All You Need",
    relatedProject: "Ứng dụng Deep Learning trong NLP",
    projectId: "PRJ-2024-001",
    type: "summary",
    typeLabel: "Tóm tắt AI",
    status: "completed",
    statusLabel: "Hoàn thành",
    timestamp: "10:15 hôm qua",
    duration: "2 phút",
    details: "Hoàn tất trích xuất 3 luận điểm cốt lõi: Vấn đề nghiên cứu, Cơ chế Self-Attention & Ý nghĩa thực tiễn."
  },
  {
    id: "task-004",
    name: "Thu thập bài báo khoa học: Cơ chế Attention",
    relatedProject: "Ứng dụng Deep Learning trong NLP",
    projectId: "PRJ-2024-001",
    type: "harvest",
    typeLabel: "Thu thập bài báo",
    status: "completed",
    statusLabel: "Hoàn thành",
    timestamp: "09:00 hôm qua",
    duration: "1 phút",
    details: "Đã lập chỉ mục 12 tài liệu liên quan từ kho lưu trữ arXiv và CrossRef."
  },
  {
    id: "task-005",
    name: "Tóm tắt bài báo: BERT và Transformers",
    relatedProject: "Ứng dụng Deep Learning trong NLP",
    projectId: "PRJ-2024-001",
    type: "summary",
    typeLabel: "Tóm tắt AI",
    status: "processing",
    statusLabel: "Đang xử lý",
    timestamp: "08:45 hôm qua",
    duration: "4 phút",
    progress: 42,
    details: "Đang tổng hợp luận điểm so sánh giữa cơ chế MLM của BERT và autoregressive của GPT."
  },
  {
    id: "task-006",
    name: "Đồng bộ danh mục trích dẫn BibTeX",
    relatedProject: "Hệ thống RAG Y sinh & Phân tích Dữ liệu Gen",
    projectId: "PRJ-2024-003",
    type: "extract",
    typeLabel: "Trích xuất tài liệu",
    status: "completed",
    statusLabel: "Hoàn thành",
    timestamp: "2 ngày trước",
    duration: "1 phút",
    details: "Đã chuẩn hóa 16 mục tài liệu tham khảo theo định dạng APA 7th Edition."
  },
  {
    id: "task-007",
    name: "Thu thập dữ liệu gen từ PubMed",
    relatedProject: "Hệ thống RAG Y sinh & Phân tích Dữ liệu Gen",
    projectId: "PRJ-2024-003",
    type: "harvest",
    typeLabel: "Thu thập bài báo",
    status: "completed",
    statusLabel: "Hoàn thành",
    timestamp: "3 ngày trước",
    duration: "7 phút",
    details: "Đã tải thành công 45 tóm tắt bài báo y sinh học phân tử."
  },
  {
    id: "task-008",
    name: "Phân tích tính nhất quán văn phong học thuật",
    relatedProject: "Ứng dụng Deep Learning trong NLP",
    projectId: "PRJ-2024-001",
    type: "summary",
    typeLabel: "Tóm tắt AI",
    status: "completed",
    statusLabel: "Hoàn thành",
    timestamp: "4 ngày trước",
    duration: "3 phút",
    details: "Kiểm tra 3,420 từ; phát hiện 2 điểm cần bổ sung trích dẫn nguồn."
  },
  {
    id: "task-009",
    name: "Trích xuất công thức toán từ file PDF",
    relatedProject: "Khoa học máy tính",
    projectId: "PRJ-2024-004",
    type: "extract",
    typeLabel: "Trích xuất tài liệu",
    status: "failed",
    statusLabel: "Thất bại",
    timestamp: "5 ngày trước",
    duration: "2 phút",
    errorReason: "Tài liệu nguồn bị khóa DRM hoặc phông chữ toán học bị mã hóa nhị phân.",
    details: "Không thể trích xuất các phương trình vi phân tại trang 4."
  },
  {
    id: "task-010",
    name: "Tự động tạo tóm tắt chuyên sâu cho bài báo PhoBERT",
    relatedProject: "Ứng dụng Deep Learning trong NLP",
    projectId: "PRJ-2024-001",
    type: "summary",
    typeLabel: "Tóm tắt AI",
    status: "completed",
    statusLabel: "Hoàn thành",
    timestamp: "6 ngày trước",
    duration: "2 phút",
    details: "Trích xuất thành công đóng góp cho bài toán nhận dạng thực thể tiếng Việt."
  }
];
export {
  initialManuscripts,
  initialPapers,
  initialProjects,
  initialTasks,
  initialUser
};
