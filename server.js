require('dotenv').config();
const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const connectDB = require('./config/db');
const User = require('./models/User');

const authRoutes = require('./routes/authRoutes');
const leaveRoutes = require('./routes/leaveRoutes');
const adminRoutes = require('./routes/adminRoutes');
const notificationRoutes = require('./routes/notificationRoutes');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
});
app.set('io', io);

// Middleware
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use('/public', express.static(path.join(__dirname, 'public')));
app.use('/views', express.static(path.join(__dirname, 'views')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/notifications', notificationRoutes);

// Socket events
io.on('connection', (socket) => {
  console.log('Socket connected:', socket.id);
  
  // Join user-specific room when authenticated
  socket.on('join-user-room', (userId) => {
    socket.join(`user_${userId}`);
    console.log(`User ${userId} joined their room`);
  });
  
  socket.on('disconnect', () => {
    console.log('Socket disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 5000;

connectDB()
  .then(async () => {
    // Print admin credentials
    try {
      const admin = await User.findOne({ role: 'admin' });
      if (admin) {
        console.log('\n' + '='.repeat(60));
        console.log('📋 ADMIN CREDENTIALS');
        console.log('='.repeat(60));
        console.log(`   Email/ID: ${admin.email}`);
        console.log(`   Password: admin123 (default from seed)`);
        console.log(`   Role: ${admin.role}`);
        console.log('='.repeat(60) + '\n');
      } else {
        console.log('\n' + '='.repeat(60));
        console.log('⚠️  No admin user found in database');
        console.log('   Run "npm run seed" to create admin user');
        console.log('   Default credentials: admin@example.com / admin123');
        console.log('='.repeat(60) + '\n');
      }
    } catch (err) {
      console.log('\n⚠️  Could not fetch admin credentials:', err.message);
      console.log('   Default credentials: admin@example.com / admin123\n');
    }

    server.listen(PORT, () => {
      console.log(`✅ SmartLeave+ server running on port ${PORT}`);
      console.log('');

      const baseUrl = `http://localhost:${PORT}`;

      // Show login page link (clickable in most terminals)
      try {
        const fs = require('fs');
        const viewsDir = path.join(__dirname, 'views');
        const files = fs.readdirSync(viewsDir);
        const loginFile = files.find((f) => f.toLowerCase() === 'login.html');
        if (loginFile) {
          const loginUrl = `${baseUrl}/views/${loginFile}`;
          console.log('🔗 Login Page (click to open):');
          console.log(`   ${loginUrl}`);
          console.log('');

          if (process.env.AUTO_OPEN === 'true') {
            const { exec } = require('child_process');
            if (process.platform === 'win32') {
              exec(`cmd /c start "" "${loginUrl}"`, (error) => {
                if (error) console.error('Failed to open browser:', error.message);
              });
            } else if (process.platform === 'darwin') {
              exec(`open "${loginUrl}"`, (error) => {
                if (error) console.error('Failed to open browser:', error.message);
              });
            } else {
              exec(`xdg-open "${loginUrl}"`, (error) => {
                if (error) console.error('Failed to open browser:', error.message);
              });
            }
          }
        } else {
          console.log(`⚠️  login.html not found in views; open the app root: ${baseUrl}`);
        }
      } catch (err) {
        console.log(`⚠️  Could not read views directory; open the app root: ${baseUrl}`);
      }
    });
  })
  .catch((err) => {
    console.error('❌ Failed to connect DB', err);
    process.exit(1);
  });
