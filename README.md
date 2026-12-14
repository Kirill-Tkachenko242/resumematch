# ResumeMatch

**ResumeMatch** is a full-stack web application that evaluates how well a candidate's resume fits a job description, explains each category score, and tracks score improvements across resume versions.

Instead of asking a Large Language Model (LLM) to assign an opaque percentage directly, ResumeMatch separates text understanding from mathematical scoring:
1. **LLM Extraction (`Claude API`):** Parses unstructured PDF/DOCX resumes and job descriptions into structured JSON (`skills`, `years_of_experience`, `education`, `keywords`).
2. **Deterministic Scoring Engine:** Computes repeatable, explainable scores using fixed weighted formulas (`50% Skills + 30% Experience & Education + 20% Keywords`), with experience scaled proportionally by skill overlap.
3. **AI Feedback:** Generates plain-English improvement tips from the computed score breakdown without altering the numerical score.

---

## Key Features

### Candidate
* **Resume Upload & Parsing:** Upload `.pdf` or `.docx` resumes with binary file-signature validation and automatic structured data extraction.
* **Match Breakdown:** View overall score alongside category scores (Skills, Experience, Keywords), matched/missing skills, and actionable improvement suggestions.
* **In-App Profile Editor:** Add or remove skills, adjust years of experience, and update education directly in the browser—saving each edit as an immutable new snapshot (`v1`, `v2`, …).
* **Score History Chart:** Track how edits affect the match score for the same role over time on an SVG line chart.
* **Job Board & Applications:** Browse open vacancies, check fit before applying, and submit or update applications using a chosen resume version.

### Company
* **Job Management:** Create, edit, close, or delete job postings with automatic requirement extraction.
* **Ranked Applicant Tracking:** View all applicants for a role automatically sorted by match score, complete with category breakdowns.

### Administrator
* **Configurable Matching Rules:** Create and manage job categories, accepted degree backgrounds, and custom skill weights (validated to total 100%) without modifying source code.
* **Platform Statistics:** Monitor total registered users, analysed resumes, and active job postings.

---

## Tech Stack

* **Frontend:** React 19, Vite, React Router, custom SVG charts, CSS variables (light & dark themes)
* **Backend:** Node.js 20, Express 5, JWT authentication, `bcrypt`, `pdf-parse`, `mammoth`
* **Database:** PostgreSQL 16 (with `JSONB` storage for cached extractions and score explanations)
* **AI Integration:** Anthropic Claude API (`claude-haiku-5-5` by default, configurable via `CLAUDE_MODEL`)
* **Deployment & CI:** Docker, Docker Compose, Caddy (reverse proxy & automatic HTTPS), GitHub Actions

---

## Project Structure

```text
resumematch/
├── .github/workflows/ci.yml        # GitHub Actions CI (backend unit tests + frontend lint/build)
├── docker-compose.yml              # Multi-container setup (PostgreSQL, Express API, Caddy web server)
├── backend/
│   ├── server.js                   # Express application entry point
│   ├── db.js                       # PostgreSQL connection pool with retry logic
│   ├── schema.sql                  # Relational database schema (7 tables) and seed categories
│   ├── middleware/auth.js          # JWT verification and Role-Based Access Control (RBAC)
│   ├── routes/                     # REST endpoints (authRoutes, resumes, jobs, scores, applications, admin)
│   ├── services/
│   │   ├── claude.js               # Structured JSON extraction via Claude API
│   │   ├── scoring.js              # Deterministic MCDA scoring functions
│   │   └── explain.js              # Plain-English score explanation generator
│   ├── scripts/create-admin.js     # CLI helper to create or promote an admin user
│   ├── tests/
│   │   ├── scoring.test.js         # 19 unit tests for the scoring module
│   │   └── integration.test.js     # 12 API integration and security tests
│   └── eval/
│       ├── dataset.json            # 5 sample resumes, 4 job descriptions, and manual baseline ratings
│       └── evaluate.js             # Benchmark script comparing system scores against manual ratings
└── frontend/
    ├── Caddyfile                   # Caddy reverse proxy and SPA routing configuration
    └── src/
        ├── api.js                  # Fetch wrapper with automatic Bearer token injection
        ├── components/             # Reusable UI components (Nav, ScoreChart)
        └── pages/                  # Role views (Auth, Resumes, Match, Jobs, Applicants, Admin)