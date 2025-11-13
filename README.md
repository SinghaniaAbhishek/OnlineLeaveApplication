# SmartLeave+ – Hierarchical Online Leave Management System

SmartLeave+ is a full-stack Node.js + MongoDB web application for managing hierarchical leave approvals in colleges: Student → Class Teacher → HOD.

## Tech Stack
- Node.js, Express.js
- MongoDB with Mongoose
- JWT Auth, bcryptjs
- Multer for uploads
- Socket.io for real-time notifications
- Frontend: HTML5, Bootstrap 5, Chart.js, Toastify.js

## Features
- Role-based access: admin, student, teacher, HOD
- Students apply for leave with optional document upload
- Teacher/HOD approve or reject with remarks; automatic forwarding
- Notifications for status changes (in-app via Socket.io)
- Dashboards with charts (Chart.js)

## Getting Started

### Prerequisites
- Node.js 18+
- MongoDB running locally or a MongoDB Atlas connection string

### Setup
1. Clone repo (or use the generated directory):
   ```bash
   git clone <this_repo_url>
   cd SmartLeavePlus
   ```
2. Create a .env file:
   ```env
   PORT=5000
   MONGO_URI=mongodb://127.0.0.1:27017/smartleaveplus
   JWT_SECRET=change_this_in_production
   ```
3. Install dependencies:
   ```bash
   npm install
   ```
4. Run in dev mode:
   ```bash
   npm run dev
   ```
5. Open the login page:
   - http://localhost:5000/views/login.html

### Scripts
- `npm run dev` – start with nodemon
- `npm start` – start server

## API Endpoints (summary)
- POST `/api/auth/register` (admin) – create user
- POST `/api/auth/login` – login
- POST `/api/leave/apply` (student) – apply leave (multipart form)
- PATCH `/api/leave/approve/:id` (teacher/hod) – approve/forward
- PATCH `/api/leave/reject/:id` (teacher/hod) – reject
- GET `/api/notifications` – list my notifications


