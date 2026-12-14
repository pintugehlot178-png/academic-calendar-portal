# J & D Institute of Nursing — Academic & Administrative Calendar Portal

An online, cloud-syncable Academic & Administrative Calendar Portal for **J & D Institute of Nursing (Pipodara, Surat, Gujarat)** designed to keep administrators alert at all times about:
- **Statutory Renewals & Registrations** (GNC College Code, INC/GNC Affiliation, Fire Safety NOC, Bus PUC/Fitness/Insurance, SBI Bank Guarantee, Scholarship Portal)
- **Inspections & Audits** (INC/GNC Suitability Inspection, Pre-Inspection Readiness Audits, Anti-Ragging & ICC Statutory Meetings)
- **Marks, Exams & Academic Events** (Internal/Sessional Marks Submission Deadlines, VNSGU/GNC Exam Forms & Finals, Admissions, Clinical Makeup Postings)
- **Programmes & Institutional Events** (Lamp Lighting & Oath Ceremony, Republic Day, Independence Day, International Nurses Day)
- **Holidays & Off-Days** (Official 2027 Gujarat GAD Public Holidays, Diwali/Christmas Breaks, 1st & 3rd Saturday Off Policy)

---

## Default Login Credentials

| Role | Login ID | Default Password | Access Level |
| :--- | :--- | :--- | :--- |
| **Administrator** | `admin` | `admin123` | Full control (create/edit/delete, roll over renewals, change credentials & settings) |
| **Staff / Faculty** | `staff` | `staff123` | Read-only visibility across alerts, calendar, exams & holidays |

> **Important:** Change the default credentials inside **Settings & Credentials** (or via `ADMIN_USER`, `ADMIN_PASSWORD`, `STAFF_USER`, `STAFF_PASSWORD` environment variables on Vercel) before sharing the online URL.

---

## Deploying Online (GitHub + Vercel + Neon PostgreSQL)

1. **Create a Neon Database** at [neon.tech](https://neon.tech) and copy your `DATABASE_URL`.
2. **Create a GitHub Repository** (e.g. `academic-calendar-portal`) under your GitHub account.
3. **Push to GitHub**:
   - Run `PUSH_TO_GITHUB.bat` (or `git remote add origin <REPO_URL>` and `git push -u origin main`).
4. **Deploy on Vercel**:
   - Import the GitHub repo at [vercel.com](https://vercel.com).
   - Add Environment Variables:
     - `DATABASE_URL` = *(your Neon PostgreSQL connection string)*
     - `AUTH_SECRET` = *(a long random secret string)*
     - Optional: `ADMIN_USER`, `ADMIN_PASSWORD`, `STAFF_USER`, `STAFF_PASSWORD`
   - Click **Deploy**.

---

## Running Locally on Windows

Double-click **`START_PORTAL.bat`** or run:
```bash
npm install
npm start
```
Then open `http://localhost:5050`.
