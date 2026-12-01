# MediConnect — Cloud-Native Telemedicine & Healthcare Platform

[![Infrastructure & Container CI Validation](https://github.com/harshitagrawal01/MediConnect/actions/workflows/ci-validate.yml/badge.svg)](https://github.com/harshitagrawal01/MediConnect/actions/workflows/ci-validate.yml)

**Live Patient App:** [medi-connect-lake.vercel.app](https://medi-connect-lake.vercel.app) | **Doctor & Admin Portal:** [medi-connect-2.vercel.app](https://medi-connect-2.vercel.app)

**MediConnect** is a full-stack telemedicine platform (MERN, Socket.IO, Agora WebRTC, Razorpay) that I originally built as a web app and later re-architected from scratch onto a production-grade **AWS EKS Kubernetes** stack with **Terraform, Multi-Stage Docker, GitHub Actions (SonarCloud + Trivy), ArgoCD GitOps, and Grafana**.

> **Cloud FinOps Note:** I provisioned and ran the full 3-tier stack on **Amazon EKS (v1.31)** across private subnets with a NAT Gateway, ArgoCD, and Grafana (see live production proofs below). Because keeping an EKS control plane + NAT Gateway + worker nodes running idle costs `$110+/month`, I tore down the AWS cluster after verifying the migration and kept the zero-cost **Vercel + Render** deployment live for public UI demos. Every push to `main` still runs automated Terraform, Kubernetes v1.31 (`kubeconform`), and Multi-Stage Docker build validation in GitHub Actions.

---

## System Architecture

```mermaid
flowchart TD
    Commit["Git Push / PR"] --> Sonar["1. SonarCloud SAST Scan"]
    Sonar --> Build["2. Multi-Stage Docker Build"]
    Build --> Trivy["3. Aqua Trivy CVE Scan"]
    Trivy --> ECR["4. Push Verified Image to Amazon ECR"]
    ECR -.->|"GitOps Auto-Sync"| ArgoCD["ArgoCD (Continuous Delivery)"]

    Users["Patients / Doctors / Admins"] --> IGW["AWS VPC (10.0.0.0/16) — Public Subnets + NAT Gateway"]

    subgraph EKS["Amazon EKS v1.31 Cluster (Private Subnets, 1-4 Auto-Scaling Nodes)"]
        direction LR
        FrontendPods["Frontend Deployment\n2 Replicas (nginx:alpine)"]
        AdminPods["Admin Deployment\n2 Replicas (nginx:alpine)"]
        BackendPods["Backend API & Socket.IO\n2 Replicas (Non-Root node:24-alpine)"]
    end

    ArgoCD --> FrontendPods
    ArgoCD --> AdminPods
    ArgoCD --> BackendPods

    IGW --> FrontendPods
    IGW --> AdminPods
    IGW --> BackendPods

    EKS -.->|"Cluster & Pod Metrics"| Grafana["Grafana Observability Dashboards"]

    BackendPods --> Mongo[("MongoDB Atlas")]
    BackendPods --> Cloudinary["Cloudinary CDN"]
    BackendPods --> Agora["Agora WebRTC"]
    BackendPods --> Razorpay["Razorpay Payments"]
    BackendPods --> Brevo["Brevo SMTP"]
```

---

## Key Engineering Highlights

### 1. Infrastructure as Code (`terraform/`)
- Provisioned a custom **Multi-AZ AWS VPC (`10.0.0.0/16`)** across `us-east-1a` and `us-east-1b` with isolated Public (`10.0.1.0/24`, `10.0.2.0/24`) and Private (`10.0.3.0/24`, `10.0.4.0/24`) subnets, Internet Gateway, Elastic IP + NAT Gateway, IAM roles, and a managed **Amazon EKS v1.31** node group (`min=1`, `desired=3`, `max=4` `t3.small` nodes).

### 2. Hardened Multi-Stage Containers & Kubernetes Resilience (`k8s/` & `Dockerfile`)
- **Backend (`backened/Dockerfile`):** Multi-stage `node:24-alpine` build stripping dev dependencies (`--omit=dev`) and executing under a dedicated non-root user (`appuser:appgroup`).
- **Frontends (`fronted/Dockerfile`, `admin/Dockerfile`):** Compiles React 19 + Vite bundles in Node 24 and serves static assets via `nginx:alpine` with custom SPA routing (`nginx.conf`).
- **Kubernetes Probes & Resource Guards (`k8s/`):** All 3 deployments run 2 replicas with explicit CPU/Memory `requests` and `limits` (preventing noisy-neighbor OOM crashes) plus `readinessProbe` / `livenessProbe` targeting `/api/health`, which dynamically checks live MongoDB connectivity (`mongoose.connection.readyState === 1`).

### 3. DevSecOps CI/CD, GitOps & Observability (`.github/workflows/`)
- **3 Path-Filtered Delivery Pipelines (`backend.yml`, `frontend.yml`, `admin.yml`):** Run **SonarCloud SAST** static analysis, build multi-stage Docker images, run **Aqua Trivy** container vulnerability scans (`CRITICAL/HIGH` OS & library CVEs), and push verified images to **Amazon ECR**.
- **Main-Branch CI Validation (`ci-validate.yml`):** Automatically runs offline `terraform validate`, strict Kubernetes v1.31 schema validation (`kubeconform`), and all 3 Docker builds on every push to `main`.
- **GitOps & Monitoring:** Continuous delivery managed via **ArgoCD** (`Synced` & `Healthy` across 17 cluster resources) with **Grafana** dashboards tracking cluster-level and `mediconnect` pod-level CPU/memory telemetry.

### 4. Full-Stack Telemedicine Features
- **3-Tier JWT RBAC:** Separate authentication middlewares (`authUser`, `authDoctor`, `authAdmin`) with Brevo OTP email verification.
- **Real-Time Chat & HD Video:** Room-scoped **Socket.IO** messaging (live online/offline presence, typing indicators, `message_seen` read receipts, medical report uploads via Cloudinary) and server-signed **Agora WebRTC** video consultation channels.
- **Appointments & Payments:** Slot locking, doctor accept/cancel workflows, earnings tracking, and **Razorpay** payment verification.

---

## Quick Local Setup & Offline Verification

### Option 1: Run Full 3-Tier Stack Locally with Docker Compose
```bash
git clone https://github.com/harshitagrawal01/MediConnect.git
cd MediConnect

# Add your environment variables in backened/.env (see Environment Variables below)
docker compose up --build
```
- **Patient App:** `http://localhost:5173`
- **Doctor & Admin Portal:** `http://localhost:5174`
- **Backend API & Health Probe:** `http://localhost:4000/api/health`

### Option 2: Verify Terraform & Kubernetes Manifests Offline (No AWS Account Needed)
```bash
# Validate Terraform VPC & EKS IaC
(cd terraform && terraform init -backend=false && terraform validate)

# Validate Kubernetes v1.31 Deployments & Services (requires kubeconform)
kubeconform -kubernetes-version 1.31.0 -summary -strict k8s/
```

---

## Live AWS EKS, ArgoCD & Grafana Production Proofs

### 1. ArgoCD GitOps Application Tree (Healthy & Synced — 6 Running Pods Across 3 Tiers)
![ArgoCD GitOps Tree](docs/screenshots/01-argocd-gitops-tree.png)

### 2. Amazon EKS v1.31 Cluster (`mediconnect-cluster` — Active in `us-east-1`)
![AWS EKS Active Cluster](docs/screenshots/02-aws-eks-cluster-active.png)

### 3. Grafana Observability — Cluster Compute Resources (`argocd`, `mediconnect`, `monitoring`)
![Grafana Cluster Metrics](docs/screenshots/03-grafana-cluster-metrics.jpg)

### 4. Grafana Observability — `mediconnect` Namespace Pod-Level CPU Telemetry
![Grafana Namespace Pods](docs/screenshots/04-grafana-namespace-pods.jpg)

### 5. GitHub Actions — 3 Independent Path-Filtered DevSecOps CI/CD Pipelines
![GitHub Actions Pipelines](docs/screenshots/05-github-actions-pipelines.jpg)

### 6. SonarCloud SAST — Static Code & Security Analysis (`6.9k LOC`)
![SonarCloud SAST Overview](docs/screenshots/06-sonarcloud-sast-overview.png)

---

## Repository Structure

```text
MediConnect/
├── .github/workflows/
│   ├── ci-validate.yml          # Main-branch CI: Terraform Validate, kubeconform K8s v1.31 Check, 3-Tier Docker Builds
│   ├── backend.yml              # Backend DevSecOps Pipeline (SonarCloud -> Docker -> Trivy -> Amazon ECR)
│   ├── frontend.yml             # Patient Frontend DevSecOps Pipeline (SonarCloud -> Docker -> Trivy -> Amazon ECR)
│   └── admin.yml                # Admin Portal DevSecOps Pipeline (SonarCloud -> Docker -> Trivy -> Amazon ECR)
├── terraform/                   # Multi-AZ AWS VPC (10.0.0.0/16), Subnets, NAT Gateway, IAM & EKS v1.31 IaC
├── k8s/                         # 2-Replica Deployments (Resource Limits + Health Probes) & Services
├── docker-compose.yml           # 1-command local 3-tier Docker Compose stack with healthchecks
├── backened/                    # Express 5 + Socket.IO + Mongoose API & Non-Root Node 24 Alpine Dockerfile
├── fronted/                     # Patient Web App (React 19, Vite, Tailwind) & Multi-Stage Nginx Dockerfile
├── admin/                       # Doctor & Admin Dashboard (React 19, Vite, Tailwind) & Multi-Stage Nginx Dockerfile
└── docs/screenshots/            # Live AWS EKS, ArgoCD, Grafana, GitHub Actions & SonarCloud Proofs
```

---

## Environment Variables (`backened/.env`)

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
