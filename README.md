# 🚀 LeetCode AI Mentor

### An AI-Powered Chrome Extension for Learning DSA the Right Way

LeetCode Mentor AI is designed to transform the way you practice Data Structures and Algorithms. Instead of directly revealing solutions, it guides you step-by-step using structured hints, AI-powered explanations, code reviews, and spaced repetition revision tracking — helping you truly understand problems rather than memorize answers.

---

## ✨ Features

### 🔍 Explain Question
Before jumping into coding, it's crucial to fully understand the problem. This feature provides:
* Clear breakdown of problem statements
* Key observations and constraints
* Hidden patterns and insights
* Intuition behind solving the problem

### 💡 Progressive Hint System
Each problem is carefully structured into 3 approaches (**Brute Force**, **Better**, **Optimal**). Each approach contains 4 progressive hints followed by a complete solution with complexity analysis, ensuring guided learning at every step.

### 🧠 Spaced Repetition Revision
Automatically schedules problems for spaced review (Day 3, Day 7 intervals). Helps retain tricky edge cases and core problem-solving intuition over time.

### 📝 AI Code Review
Submit your code snippet directly from the LeetCode editor to receive:
* Code correctness check
* Time & Space complexity analysis
* Unhandled edge cases
* Modularity and variable naming feedback
* Interview readiness score (1-10)

### 📊 Streak & Progress Tracking
* Real-time streak tracking
* Hint unlock progress per approach
* Overall user statistics

---

## 🖼️ Screenshots

| 🔍 Explain Question | 🧠 Revise Question |
| :---: | :---: |
| ![Explain Question](assets/explain.png) | ![Revise Questions](assets/revise.png) |

| 📝 AI Code Review | 💡 Progressive Hint System |
| :---: | :---: |
| ![AI Code Review UI](assets/codereview.png) | ![Progressive Hints](assets/hint.png) |

---

## 📐 Architecture & AI Resilience Chain

```mermaid
graph TD
    subgraph Client ["Client Side (Browser)"]
        LE[LeetCode Webpage] <--> |DOM Scraping & Overlay| EXT[Chrome Extension Manifest V3]
        EXT <--> |JS UI Elements & State| UI[Glassmorphic Floating UI]
    end

    subgraph Backend ["Server Side (Spring Boot)"]
        EXT <--> |HTTP REST / JWT / SSE Streams| API[Spring Boot REST API]
        API <--> |Spaced Repetition / Streaks / Progress| DB[(PostgreSQL Database)]
        API <--> |API Cache / Rate Limits| REDIS[(Redis Cache)]
    end

    subgraph AI ["AI Services (Resilience Fallback Chain)"]
        API --> |1. Primary Model| GROQ[Groq Cloud: Llama 3.3 70B]
        API -.-> |2. Automatic Fallback| GEMINI[Google Gemini 2.5 Flash]
    end

    classDef client fill:#7f5af0,stroke:#2cb67d,stroke-width:2px,color:#fff;
    classDef server fill:#2cb67d,stroke:#7f5af0,stroke-width:2px,color:#fff;
    classDef ai fill:#ff8906,stroke:#e53e3e,stroke-width:2px,color:#fff;
    
    class LE,EXT,UI client;
    class API,DB,REDIS server;
    class GROQ,GEMINI ai;
```

---

## 🛠 Tech Stack

### Frontend
* Chrome Extension (Manifest V3)
* Vanilla JavaScript, HTML5, Glassmorphic CSS3
* Content Script DOM injection with Shadow DOM encapsulation

### Backend
* Java 21 (Eclipse Temurin)
* Spring Boot 3.3.0 (Spring Web, WebFlux, Spring Security, Spring Data JPA, Actuator)
* HikariCP (Tuned for scale-to-zero serverless PostgreSQL)
* JJWT 0.12.5 (HMAC-SHA256 Stateless Authentication)

### Infrastructure & Persistence
* **PostgreSQL 16**: Neon Serverless Postgres (production) / Docker Postgres (local)
* **Redis 7**: Upstash Redis with TLS (production) / Docker Redis (local)
* **AI Providers**: Groq API (`llama-3.3-70b-versatile`) as primary, Google Gemini (`gemini-2.5-flash`) as fallback

---

## 🔧 Environment Variables

All configuration is driven by environment variables:

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `SPRING_PROFILES_ACTIVE` | No | `dev` | Active profile: `dev` for local, `prod` for production |
| `SERVER_PORT` / `PORT` | No | `9094` | HTTP server listening port (Render sets `PORT`) |
| `DB_HOST` | Yes | `postgres` | PostgreSQL hostname (e.g. `ep-xyz.neon.tech`) |
| `DB_PORT` | No | `5432` | PostgreSQL port |
| `DB_NAME` | Yes | `leetcode_mentor` | PostgreSQL database name |
| `DB_USERNAME` | Yes | `postgres` | PostgreSQL database user |
| `DB_PASSWORD` | Yes | - | PostgreSQL database password |
| `DB_SSLMODE` | No | `prefer` | SSL mode (`prefer` for local Docker, `require` for Neon) |
| `REDIS_HOST` | Yes | `redis` | Redis host (e.g. `us1-xyz.upstash.io`) |
| `REDIS_PORT` | No | `6379` | Redis port |
| `REDIS_USERNAME` | No | `default` | Redis username (Upstash default: `default`, local: empty) |
| `REDIS_PASSWORD` | No | (empty) | Redis password (Upstash password, local: empty) |
| `REDIS_SSL_ENABLED` | No | `false` | Enable TLS (`false` for local Docker, `true` for Upstash) |
| `JWT_SECRET` | Yes | - | Cryptographic Base64 secret (>= 32 bytes / 256 bits) |
| `JWT_ACCESS_EXPIRY` | No | `900000` | Access token lifespan in ms (15 minutes) |
| `JWT_REFRESH_EXPIRY` | No | `2592000000` | Refresh token lifespan in ms (30 days) |
| `GROQ_API_KEY` | Yes | - | Groq Cloud API key for Llama 3.3 70B |
| `GROQ_API_URL` | No | (Groq URL) | Groq chat completions endpoint URL |
| `GEMINI_API_KEY` | No | (empty) | Google Gemini API key for fallback inference |
| `GEMINI_API_URL` | No | (Gemini URL) | Google Generative Language API base URL |
| `GEMINI_MODEL` | No | `gemini-2.5-flash` | Gemini model name |
| `OPENROUTER_API_KEY` | No | (empty) | OpenRouter API key (optional/reserved) |
| `CORS_ALLOWED_ORIGINS` | No | `chrome-extension://*` | Comma-separated allowed origins (wildcard extension pattern) |

---

## ⚡ API Endpoints

### 🔐 Authentication (`/api/auth`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Register a new user account. |
| `POST` | `/api/auth/login` | Authenticate user and return access & refresh JWT tokens. |
| `POST` | `/api/auth/refresh` | Refresh an expired access token using a valid refresh token. |
| `POST` | `/api/auth/logout` | Revoke active refresh token. |

### 🤖 AI Generation & Mentorship (`/api/ai`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/ai/generate` | Synchronous AI response (checks Redis cache -> Groq -> Gemini fallback). |
| `POST` | `/api/ai/generate/stream` | Server-Sent Events (SSE) token stream for real-time hint generation. |
| `POST` | `/api/ai/gemini/generate` | Direct Gemini rescue generation. |

### 🔄 Spaced Repetition Revision (`/api/revision`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/revision/queue` | Fetch today's revision queue (Day 3 & Day 7 problems). |
| `POST` | `/api/revision/complete` | Mark a revision problem completed and update spaced schedule. |
| `GET` | `/api/revision/pending` | Fetch count of pending/overdue revisions. |

### 🔍 Code Review (`/api/review`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `POST` | `/api/review/code` | Submit user solution for automated code review & complexity analysis. |

### 📊 Progress Tracking (`/api/progress`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/progress/{problemSlug}` | Retrieve unlocked hints status across approaches for a problem. |
| `POST` | `/api/progress/update` | Update progressive hint count for the current session. |
| `POST` | `/api/progress/solve` | Mark the problem as solved and record user stats. |

### 👤 User Profile (`/api/user`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/user/me` | Fetch current authenticated user's stats, streak, and problem totals. |
| `POST` | `/api/user/reset` | Reset all user progress and stats back to zero. |

### 🏢 Company Question Tags (`/api/company-questions`)
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/company-questions` | List questions tagged for a specific company and difficulty. |
| `GET` | `/api/company-questions/problem` | Get company frequency tags for a given problem slug. |
| `POST` | `/api/company-questions/import` | Admin endpoint to batch import company question frequency data. |

### 🩺 Actuator Health & Monitoring
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/actuator/health` | Lightweight service health probe (`{"status":"UP"}`) for keep-alive pings. |

---

## 📂 Folder Structure

```text
LeetCode-Mentor-AI/
├── assets/                     # App screenshots & assets
├── backend/                    # Spring Boot 3 Backend
│   ├── src/
│   │   ├── main/
│   │   │   ├── java/com/leetcodementor/
│   │   │   │   ├── config/      # Security, CORS, Redis, Actuator, Web Config
│   │   │   │   ├── controller/  # REST Controllers (Auth, AI, Revision, Progress, Review, etc.)
│   │   │   │   ├── dto/         # Request & Response Data Transfer Objects
│   │   │   │   ├── entity/      # JPA Hibernate Entities
│   │   │   │   ├── enums/       # Topic, Company, Difficulty, Approach enums
│   │   │   │   ├── exception/   # Custom exceptions and GlobalExceptionHandler
│   │   │   │   ├── ratelimit/   # In-memory TokenBucket RateLimitFilter with eviction
│   │   │   │   ├── repository/  # Spring Data JPA repositories
│   │   │   │   ├── scheduler/   # Revision & streak midnight schedulers
│   │   │   │   ├── security/    # JWT filters, User Details, token validation
│   │   │   │   └── service/     # Business logic, Groq LLM & Gemini fallback services
│   │   │   └── resources/
│   │   │       ├── application.yml
│   │   │       ├── application-prod.yml
│   │   │       └── logback-spring.xml
│   │   └── test/                # Unit, CORS, and Integration Tests
│   ├── .dockerignore            # Docker build ignore patterns
│   ├── Dockerfile               # Multi-stage optimized Docker build (Alpine JRE)
│   └── pom.xml                  # Maven dependencies & build configuration
├── extension/                  # Chrome Extension (Manifest V3)
│   ├── api/                    # Modularized API service wrappers
│   ├── ui/                     # Floating window template & modal controllers
│   ├── utils/                  # Scrapers, Token/Storage utils, ApiBridge, Markdown
│   ├── background.js           # Extension service worker (120s timeout, auto-retry)
│   ├── content.js              # Injectable content script with warm-up ping
│   ├── manifest.json           # Extension Manifest V3 configuration
│   ├── popup.html / popup.js   # Extension popup toolbar UI
│   └── styles.css              # Custom Glassmorphic design stylesheet
├── scripts/
│   └── set-backend-url.mjs     # CLI helper to update extension backend URL consistently
├── docker-compose.yml          # Local orchestration for PostgreSQL, Redis, Backend
├── render.yaml                 # Render Blueprint for zero-touch cloud deployment
├── .env.example                # Documented environment template with local/prod examples
└── README.md                   # Project documentation
```

---

## 🛠️ Local Development Installation

Follow these steps to run the application locally:

### Prerequisites
* Java Development Kit (JDK) 21 installed.
* Apache Maven (`mvn`) 3.9+ installed.
* Docker & Docker Compose installed.
* Node.js 18+ (for running extension helper scripts).

### Step 1: Clone Repository & Configure Environment
```bash
git clone https://github.com/yourusername/LeetCode-Mentor-AI.git
cd LeetCode-Mentor-AI
cp .env.example .env
```
Generate a secure JWT secret:
```bash
openssl rand -base64 48
```
Paste this into `JWT_SECRET` in `.env`, and provide your `GROQ_API_KEY`.

### Step 2: Start Infrastructure with Docker Compose
```bash
docker compose up -d postgres redis
```

### Step 3: Run the Backend
```bash
cd backend
mvn spring-boot:run
```
Alternatively, build and run everything in Docker:
```bash
docker compose up --build
```

### Step 4: Install the Chrome Extension
1. Open Google Chrome and go to `chrome://extensions/`.
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** and select the `extension/` directory.

---

## ☁️ Deploy on Render (Free Tier)

You can run LeetCode Mentor AI 100% free by leveraging Render (Docker Web Service), Neon (Serverless PostgreSQL), and Upstash (Serverless Redis).

### Step 1: Provision Free Database & Cache
1. **Neon PostgreSQL** ([neon.tech](https://neon.tech)):
   * Create a free PostgreSQL database.
   * Copy the connection host, database name, user, and password.
   * SSL mode is `require`.
2. **Upstash Redis** ([upstash.com](https://upstash.com)):
   * Create a free Redis database (choose same region as Neon, e.g. AWS us-east-1).
   * Note the endpoint host, password, port `6379`, and enable TLS (`REDIS_SSL_ENABLED=true`).

### Step 2: Deploy to Render via Blueprint
1. Push your code to GitHub.
2. Go to **Render Dashboard** -> **Blueprints** -> **New Blueprint Instance**.
3. Select your repository. Render reads [render.yaml](file:///home/ashu/Documents/Project's%20-%2002/LeetCode-Mentor-AI/scratch/render.yaml) automatically.
4. Fill in the `sync: false` environment variables in the Render dashboard:
   * `DB_HOST`, `DB_NAME`, `DB_USERNAME`, `DB_PASSWORD` (from Neon)
   * `REDIS_HOST`, `REDIS_PASSWORD` (from Upstash)
   * `JWT_SECRET` (generate with `openssl rand -base64 48`)
   * `GROQ_API_KEY` (from console.groq.com)
   * `GEMINI_API_KEY` (optional, from aistudio.google.com)
   * `CORS_ALLOWED_ORIGINS` (`chrome-extension://*`)
5. Click **Apply**. Render will build the Docker container and start your service at `https://your-service.onrender.com`.

### Step 3: Point Chrome Extension to Render
Run the automated script to configure both `background.js` and `manifest.json`:
```bash
node scripts/set-backend-url.mjs https://your-service.onrender.com
```
Reload the unpacked extension in `chrome://extensions/`.

### Step 4: Set Up Keep-Alive Ping (Optional but Recommended)
Render free services spin down after 15 minutes of inactivity. To keep your backend responsive during study hours:
* Set up a free HTTP ping on [cron-job.org](https://cron-job.org) or [uptimerobot.com](https://uptimerobot.com).
* Ping `GET https://your-service.onrender.com/actuator/health` every 10–14 minutes.
* Actuator's health check is isolated (`management.health.db.enabled=false`, `management.health.redis.enabled=false`) so it returns `{"status":"UP"}` without waking Neon or consuming Upstash command quotas.

---

## ⚠️ Free Tier Resource Limits & Architecture Optimizations

Running on free-tier infrastructure requires deliberate resource tuning:
* **Cold Starts**: Render free instances sleep after 15 minutes idle and take 60–120 seconds to boot on a new request. The extension includes an automatic 120-second timeout, one-time auto-retry on 502/503/504 errors, and displays a friendly *"Server is waking up, this can take up to 2 minutes…"* message in the UI instead of crashing.
* **Stream Protection**: The extension's SSE streaming client applies the 120s timeout only to waiting for the *first byte* of AI output. Once streaming commences, the timeout is cleared so long responses are never truncated mid-flight.
* **Neon Auto-Suspend**: Neon shuts down compute after ~5 minutes of idle time. HikariCP is tuned (`minimum-idle: 0`, `idle-timeout: 60000`, `max-lifetime: 240000`) so idle connections close cleanly and do not hold Neon awake or burn monthly compute hours.
* **Upstash Command Limits**: Upstash free tier allows 10,000 commands/day. Caching is used judiciously (30-day TTL for AI prompts, 24-hour TTL for revision queues), and Actuator never pings Redis during keep-alive checks.
* **512 MB Container Limit**: Memory is optimized using JVM flags (`-XX:MaxRAMPercentage=60`, `-XX:+UseSerialGC`, `-XX:TieredStopAtLevel=1`, `-XX:MaxMetaspaceSize=128m`, `-Xss512k`, `server.tomcat.threads.max=50`), capping JVM heap at ~307 MB and minimizing thread overhead.

---

## 📄 License

Distributed under the MIT License.
