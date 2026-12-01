# MediConnect

[![CI Validation](https://github.com/harshitagrawal01/MediConnect/actions/workflows/ci-validate.yml/badge.svg)](https://github.com/harshitagrawal01/MediConnect/actions/workflows/ci-validate.yml)

**Live Patient App:** [medi-connect-lake.vercel.app](https://medi-connect-lake.vercel.app) | **Doctor & Admin Portal:** [medi-connect-2.vercel.app](https://medi-connect-2.vercel.app)

MediConnect is a full-stack telemedicine platform where patients book doctors, chat in real time, and join video consultations. I first built it as a MERN app on Vercel and Render, and later moved it onto AWS EKS from scratch to learn how real cloud deployments work (Terraform, multi-stage Docker, GitHub Actions with SonarCloud and Trivy, ArgoCD, and Grafana). This repo covers both the full-stack application and its AWS EKS infrastructure.

> **Why the live link is on Vercel/Render:** I deployed and tested the full stack on AWS EKS (screenshots below). Keeping an EKS control plane, NAT Gateway, and three EC2 worker nodes running idle costs over `$110/month`, so I tore the cluster down after verifying everything and kept the free Vercel + Render setup live for UI demos. Every push to `main` still runs Terraform, Kubernetes (`kubeconform`), and Docker build checks in GitHub Actions.

---

## How it fits together

```mermaid
flowchart TD
    Commit["Git Push / PR"] --> Sonar["1. SonarCloud SAST"]
    Sonar --> Build["2. Multi-Stage Docker Build"]
    Build --> Trivy["3. Trivy CVE Scan"]
    Trivy --> ECR["4. Push to Amazon ECR"]
    ECR -.->|"GitOps Auto-Sync"| ArgoCD["ArgoCD"]

    Users["Patients / Doctors / Admins"] --> IGW["AWS VPC (Public Subnets + NAT Gateway)"]

    subgraph EKS["Amazon EKS v1.31 (Private Subnets, 3x t3.small)"]
        direction LR
        FrontendPods["Frontend (2 pods, Nginx)"]
        AdminPods["Admin (2 pods, Nginx)"]
        BackendPods["Backend API + Socket.IO (2 pods, Node 24)"]
    end

    ArgoCD --> FrontendPods
    ArgoCD --> AdminPods
    ArgoCD --> BackendPods

    IGW --> FrontendPods
    IGW --> AdminPods
    IGW --> BackendPods

    EKS -.-> Grafana["Grafana Dashboards"]

    BackendPods --> Mongo[("MongoDB Atlas")]
    BackendPods --> Cloudinary["Cloudinary"]
    BackendPods --> Agora["Agora WebRTC"]
    BackendPods --> Razorpay["Razorpay"]
    BackendPods --> Brevo["Brevo SMTP"]
```

---

## Full-stack application features

I split the app into three parts: a **Node.js + Express + Socket.IO API** (`backened/`), a **Patient web app** (`fronted/`), and a separate **Doctor & Admin portal** (`admin/`), all backed by MongoDB Atlas and Cloudinary.

- **Three-role auth & OTP verification:** Separate JWT middlewares (`authUser`, `authDoctor`, `authAdmin`) isolate Patient, Doctor, and Admin routes, with Brevo SMTP OTP verification during signup.
- **Real-time doctor-patient chat (Socket.IO):** Each booked appointment gets its own Socket.IO room (`join_room`) with live online/offline presence tracking, typing indicators, `message_seen` read receipts stored in MongoDB, and medical report uploads via Cloudinary.
- **HD video consultations (Agora WebRTC):** The backend dynamically signs scoped Agora RTC tokens (`agora-token`) per appointment channel so only the matched doctor and patient can join the video call.
- **Appointment booking & Razorpay payments:** Patients pick available doctor slots (with slot-conflict prevention) and pay online via Razorpay with server-side payment verification.
- **Doctor & Admin dashboards:** Doctors can accept/cancel appointments, track earnings, and toggle availability; Admins can onboard doctors, monitor platform-wide bookings, and manage system availability.

---

## Cloud & DevOps (what I built and what broke along the way)

### 1. AWS VPC and EKS with Terraform (`terraform/`)
I wrote the VPC, public/private subnets across two AZs, Internet Gateway, NAT Gateway, IAM roles, and the EKS v1.31 node group in Terraform.

**What broke:** The first time I brought the cluster up, the worker nodes in the private subnets could not join the EKS control plane because of a route-table/NAT misconfiguration. Once that was fixed, installing ArgoCD and Grafana ran out of room on smaller instances, so I bumped the node group to `3 x t3.small` (each `t3.small` supports up to 11 pods under AWS VPC CNI ENI limits, giving 33 pod slots across the cluster).

### 2. Containers and Kubernetes manifests (`k8s/`, `Dockerfile`)
- The backend runs on `node:24-alpine` using a two-stage build (`--omit=dev`) and drops privileges to a non-root `appuser`.
- The patient and admin React apps build in Node and are served by `nginx:alpine` with SPA fallback routing (`nginx.conf`).
- Each tier runs 2 replicas with CPU/memory `requests` and `limits` so one misbehaving pod cannot starve the node.

**Health probe lesson:** Initially I pointed both `readinessProbe` and `livenessProbe` at `/api/health`, which checks if MongoDB Atlas is connected. If MongoDB blips for a minute, Kubernetes would see liveness fail and restart every backend pod in a loop. I split them so `readinessProbe` hits `/api/health` (stops sending traffic if DB drops) while `livenessProbe` hits `/` (only checks that Node is still alive).

### 3. CI/CD, GitOps, and Monitoring (`.github/workflows/`)
- Three path-filtered workflows (`backend.yml`, `frontend.yml`, `admin.yml`) run SonarCloud, build the image, scan it with Trivy, and push to ECR. Trivy is currently set to `exit-code: '0'` (report mode) while migrating; flipping it to `'1'` turns it into a blocking gate. SonarCloud flagged 13 legacy security issues and code duplications that are tracked for cleanup.
- `ci-validate.yml` runs on every push to `main` without AWS credentials: `terraform validate`, `kubeconform` against Kubernetes 1.31, and all three Docker builds.
- ArgoCD watches `k8s/` and keeps the 6 app pods synced, while Grafana tracks cluster and pod-level CPU/memory.

---

## Trade-offs and what I would change next

| Area | What I used | What I would change in production |
| :--- | :--- | :--- |
| **Traffic** | Per-tier `LoadBalancer` Services | Put everything behind one AWS ALB Ingress + ACM TLS + custom domain |
| **Secrets** | Plain Kubernetes `Secret` (`envFrom`) | AWS Secrets Manager + External Secrets Operator |
| **Terraform state** | Local state (single-dev project) | Remote S3 backend + state locking (did this in my next project, `MoSPI-APIx`) |
| **Image tags** | `:latest` watched by ArgoCD | Immutable Git SHA tags + ArgoCD Image Updater |
| **Node sizing** | `3 x t3.small` (33 pod ENI limit) | `t3.medium` or VPC CNI Prefix Delegation for higher pod density |

---

## Run or verify locally

### Run all 3 services with Docker Compose
```bash
git clone https://github.com/harshitagrawal01/MediConnect.git
cd MediConnect

# Add your env vars in backened/.env (template at the bottom)
docker compose up --build
```
- Patient UI: `http://localhost:5173`
- Doctor/Admin UI: `http://localhost:5174`
- Backend health check: `http://localhost:4000/api/health`

### Verify Terraform and Kubernetes manifests offline
```bash
(cd terraform && terraform init -backend=false && terraform validate)
kubeconform -kubernetes-version 1.31.0 -summary -strict k8s/
```

---

## Live EKS deployment screenshots

**ArgoCD** — `mediconnect` synced and healthy across all 3 tiers (6 pods running):
![ArgoCD GitOps Tree](docs/screenshots/01-argocd-gitops-tree.png)

**Amazon EKS** — `mediconnect-cluster` active on Kubernetes 1.31 in `us-east-1`:
![AWS EKS Active Cluster](docs/screenshots/02-aws-eks-cluster-active.png)

**Grafana (Cluster)** — CPU and memory across `argocd`, `mediconnect`, and `monitoring`:
![Grafana Cluster Metrics](docs/screenshots/03-grafana-cluster-metrics.jpg)

**Grafana (Namespace Pods)** — pod-level CPU usage for the 6 MediConnect pods:
![Grafana Namespace Pods](docs/screenshots/04-grafana-namespace-pods.jpg)

**GitHub Actions** — independent path-filtered pipelines for backend, frontend, and admin:
![GitHub Actions Pipelines](docs/screenshots/05-github-actions-pipelines.jpg)

**SonarCloud** — automated static analysis run from CI:
![SonarCloud SAST Overview](docs/screenshots/06-sonarcloud-sast-overview.png)

---

## Repo layout

```text
MediConnect/
├── .github/workflows/   # ci-validate.yml (main) + backend/frontend/admin ECR pipelines
├── terraform/           # VPC, subnets, NAT Gateway, IAM, and EKS v1.31 cluster
├── k8s/                 # Deployments (resource limits + probes) and Services
├── docker-compose.yml   # Local 3-tier stack with backend healthcheck
├── backened/            # Express + Socket.IO API and non-root Node 24 Dockerfile
├── fronted/             # Patient React app and Nginx Dockerfile
├── admin/               # Doctor/Admin React app and Nginx Dockerfile
└── docs/screenshots/    # EKS, ArgoCD, Grafana, Actions, and SonarCloud screenshots
```

---

## Backend `.env` template (`backened/.env`)

```env
PORT=4000
NODE_ENV=development
MONGODB_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net
JWT_SECRET=your_jwt_secret_key
ADMIN_EMAIL=admin@mediconnect.com
ADMIN_PASSWORD=your_secure_admin_password
FRONTEND_URL=http://localhost:5173
ADMIN_URL=http://localhost:5174
BACKEND_URL=http://localhost:4000
CLOUDINARY_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_cloudinary_api_key
CLOUDINARY_SECRET_KEY=your_cloudinary_secret_key
RAZORPAY_KEY_ID=rzp_test_xxxxxxxxxxxxx
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
CURRENCY=INR
AGORA_APP_ID=your_agora_app_id
AGORA_APP_CERTIFICATE=your_agora_app_certificate
BREVO_API_KEY=your_brevo_api_key
```
