export const profile = {
  name: 'Alejandro Pérez Argüello',
  role: 'AI Researcher, Data Scientist & Computer Engineer',
  location: 'Granada, Spain',
  intro:
    "Hello! I'm Alex, a computer engineer and data scientist with a Master's degree in Data Science and Computer Engineering. I currently work in AI research at the University of Granada while pursuing a PhD in Computer Science. With a background spanning AI, data engineering, full-stack development, and cybersecurity, I enjoy building innovative solutions to complex problems and taking on challenging projects.",
};

export const projects = [
  {
    title: 'ChatWrapped',
    subtitle: 'Personal project · 2026',
    description:
      'An Android app evolved from WhatsApp Analyzer that transforms exported WhatsApp chats into a Wrapped-style interactive presentation with awards, trivia, rankings, charts, and a group dictionary. Built with Flutter and Dart, 100% private and on-device with no ads, accounts, or internet permission.',
    tags: ['Flutter', 'Dart', 'Android', 'Data visualization'],
    image: {
      src: '/chatwrapped.png',
      alt: 'ChatWrapped Android app promotional graphic showcasing awards, rankings, and group dictionary cards',
      width: 1024,
      height: 500,
      cover: true,
    },
    cta: {
      label: 'Get on Google Play',
      href: 'https://play.google.com/store/apps/details?id=com.alexpar.chatwrapped',
      external: true,
    },
  },
  {
    title: 'BEAT BONK!',
    subtitle: 'Personal project · 2026',
    description:
      'A pop-neon 2D rhythm platformer and beat-em-up built with zero-dependency HTML5 Canvas and the Web Audio API. Upload any MP3 (or play the built-in synth demo and interactive tutorial) and a client-side DSP analyzer generates a deterministic, beat-synced level in your browser.',
    tags: ['JavaScript', 'HTML5 Canvas', 'Web Audio API', 'DSP'],
    playUrl: '/beat-bonk/',
  },
  {
    title: 'Reddit Engagement & NLP',
    subtitle: "Master's Thesis · Jun. 2026",
    description:
      "Master's thesis investigating the linguistic and contextual drivers of user engagement across Reddit communities. Combines stylometry, affective lexicons (VADER, NRC-VAD v2), and Transformer emotion classification (DistilRoBERTa) with Lasso and LightGBM regression models across 80k+ posts and comments.",
    tags: ['Python', 'NLP', 'DistilRoBERTa', 'LightGBM', 'Lasso', 'PRAW'],
    paperBanner: {
      kicker: "Master's Thesis · UGR · 2026",
      title: 'Social Media Engagement & NLP',
      meta: 'DistilRoBERTa · NRC-VAD · LightGBM · Lasso',
    },
    cta: {
      label: 'Read thesis (PDF)',
      href: '/documents/TFM_Reddit_Engagement_NLP.pdf',
      external: true,
      icon: 'pdf',
    },
  },
  {
    title: 'News Analyzer',
    subtitle: "Bachelor's Final Thesis · Jun. 2025",
    description:
      'Dockerized web application that extracts data from Reddit (PRAW) and the Google News API and performs topic, sentiment and disinformation analysis using a naive Bayes classifier and zero-shot LLMs (GPT-4 API).',
    tags: ['Python', 'Docker', 'PRAW', 'Google News API', 'Naive Bayes', 'GPT-4'],
    youtubeId: 'wjrkNxGkhR4',
  },
  {
    title: 'WhatsApp Analyzer',
    subtitle: 'Personal project · Jul. 2025',
    description:
      'A tool that transforms a WhatsApp chat export into an interactive visualization that tracks all types of statistics about the users and their conversations. Built with Python (Pandas/NLTK), it generates interactive HTML reports. Later evolved into the ChatWrapped Android app.',
    tags: ['Python', 'Pandas', 'NLTK', 'Data visualization'],
    image: {
      src: '/whatsapp-analyzer.webp',
      alt: 'WhatsApp Analyzer report showing message statistics and charts per chat participant',
      width: 1200,
      height: 508,
    },
  },
];

export const experience = [
  {
    title: 'AI Researcher',
    org: 'University of Granada (UGR)',
    orgUrl: 'https://www.ugr.es/',
    place: 'Granada, Spain',
    dates: '2026 – Present',
    points: [
      'Designing and benchmarking neural network architectures and Large Language Models (including domain-specific Transformers such as BERT and PubMedBERT) to build an automated Biomedical Triangle labeler for biomedical literature.',
      'Modeling translational science papers as continuous probability distributions across the Human, Animal, and Molecular/Cellular spectrum directly from titles and abstracts, overcoming the months-long lag of manual MeSH indexing.',
      "Running large-scale GPU training, compositional regression evaluation (KL divergence, MAE, RMSE), and pipeline optimization on UGR's DaSci cluster while pursuing a PhD in Computer Science.",
    ],
  },
  {
    title: 'Software Engineering + Data Engineering Intern',
    org: 'Constella Intelligence',
    orgUrl: 'https://www.linkedin.com/company/constella/',
    place: 'Granada, Spain',
    dates: 'Oct. 2024 – May 2025',
    points: [
      "Worked on a Docker multi-container proprietary web tool (Vue) which implemented and supervised an Apache Airflow ETL pipeline that processes the world's largest breach data lake.",
      'Developed Python data mining scripts for multi-format leaks from the deep web (RegEx, pandas).',
    ],
  },
];

export const education = [
  {
    title: 'PhD in Computer Science',
    org: 'University of Granada',
    dates: '2026 – Present',
    points: ['Pursuing a doctorate in Computer Science alongside AI research work on automated biomedical literature labeling at UGR.'],
  },
  {
    title: 'Master in Data Science and Computer Engineering',
    org: 'University of Granada',
    dates: 'Jun. 2026',
    points: ['Thesis: Social media data analysis using NLP techniques focused on engagement across Reddit communities.'],
  },
  {
    title: 'B.S. in Computer Science, Software Engineering and Information Systems',
    org: 'University of Granada',
    dates: 'Jun. 2025',
    points: ['Study abroad: University of Hradec Králové, Czech Republic (Erasmus+), awarded prize for excellence during internationalization.'],
  },
];

export const skills = [
  {
    title: 'AI and Data Science',
    icon: 'cpu',
    lead: "Master's degree in Data Science and Computer Engineering:",
    points: [
      'Fluent in state of the art data analysis techniques and tools. Experience with a wide variety of datasets (image, text, genomic, time series).',
      'Advanced knowledge of natural language processing and machine learning applied to social media data.',
      'Experience with deep learning frameworks such as TensorFlow and PyTorch.',
    ],
  },
  {
    title: 'Full-stack development',
    icon: 'graph',
    lead: 'Worked on several web applications at personal, academic and professional level, including:',
    points: [
      'Full-stack development for Constella Intelligence (a cybersecurity firm that manages the biggest data lake of compromised assets in the world) using Vue and Apache Airflow.',
      'Several web applications with layered architecture using the HTML, CSS, JS, PHP and SQL stack.',
      'Final degree project: web application for online data analysis using Python (FastAPI), JavaScript (React) and MongoDB.',
    ],
  },
  {
    title: 'Data engineering',
    icon: 'database',
    lead: 'Experience in ETL and data pipeline development:',
    points: [
      'Real experience developing Python preprocessing scripts for damaged or faulty CSV, JSON and SQL files.',
      'Experience with data warehousing and business intelligence tools.',
      'Personally passionate about data visualization.',
    ],
  },
];

export const techStack = [
  { title: 'Programming languages', items: ['Python', 'R', 'C++', 'Java', 'Dart', 'Bash scripting'] },
  { title: 'Databases', items: ['SQL', 'Oracle', 'MongoDB'] },
  {
    title: 'Frameworks & libraries',
    items: ['Agentic programming', 'Transformers', 'scikit-learn', 'XGBoost', 'LightGBM', 'PyTorch', 'NumPy', 'pandas', 'Matplotlib', 'React', 'Flutter', 'Flask', 'FastAPI', 'Node.js'],
  },
  { title: 'Others', items: ['Git & GitHub', 'Docker', 'Linux', 'Gephi'] },
];

// level: number of CEFR steps reached (A1 = 1 … C2 = 6)
export const languages = [
  { name: 'Spanish', label: 'Native', level: 6 },
  { name: 'English', label: 'C1 · Cambridge', level: 5 },
  { name: 'French', label: 'B1 · DELF', level: 3 },
  { name: 'Japanese', label: 'Basic', level: 1 },
];

export const facts = [
  { label: 'Based in', value: 'Granada, Spain' },
  { label: 'Working', value: 'AI Research · UGR' },
  { label: 'Studying', value: 'PhD in Computer Science, UGR' },
  { label: 'Education', value: 'MSc Data Science, UGR (2026)' },
];

export const email = 'alexcodeprojects@gmail.com';
export const cvUrl = '/documents/Resume_2026.pdf';

export const links = [
  { label: 'GitHub', href: 'https://github.com/alexpar2/', icon: 'github' },
  { label: 'LinkedIn', href: 'https://www.linkedin.com/in/alejandro-perez-arguello-1a614b9b/', icon: 'linkedin' },
  { label: 'Telegram', href: 'https://t.me/frycat', icon: 'telegram' },
];

export const sourceUrl = 'https://github.com/alexpar2/personal-page';
