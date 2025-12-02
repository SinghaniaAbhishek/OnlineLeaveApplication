// Enhanced Main JavaScript for SmartLeave+
(function(){
  const token = localStorage.getItem('token');
  const userRole = localStorage.getItem('userRole');
  
  // Dark mode toggle
  const toggle = document.getElementById('darkToggle');
  if (toggle) {
    toggle.addEventListener('click', () => {
      document.body.classList.toggle('dark');
      localStorage.setItem('theme', document.body.classList.contains('dark') ? 'dark' : 'light');
    });
    // Restore theme
    if (localStorage.getItem('theme') === 'dark') document.body.classList.add('dark');
  }

  // Socket.io notifications
  if (window.io && token) {
    const socket = io();
    
    // Get user ID from token (simple decode, in production use proper JWT decode)
    try {
      const payload = JSON.parse(atob(token.split('.')[1]));
      if (payload.id) {
        socket.emit('join-user-room', payload.id);
      }
    } catch (e) {
      console.error('Failed to decode token for socket room');
    }
    
    socket.on('notification', async (data) => {
      // Only show notification if it's for current user
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        if (data.userId === payload.id) {
          if (window.Toastify) {
            Toastify({ 
              text: data.message, 
              duration: 4000, 
              gravity: 'top', 
              position: 'right', 
              backgroundColor: '#3b82f6',
              className: 'notification-toast'
            }).showToast();
          }
          // Update notification count
          await updateNotificationCount();
        }
      } catch (e) {
        // Fallback: show all notifications if token decode fails
        if (window.Toastify) {
          Toastify({ 
            text: data.message, 
            duration: 4000, 
            gravity: 'top', 
            position: 'right', 
            backgroundColor: '#3b82f6',
            className: 'notification-toast'
          }).showToast();
        }
        await updateNotificationCount();
      }
    });
  }

  // Update notification count
  async function updateNotificationCount() {
    if (!token) return;
    try {
      const res = await fetch('/api/notifications/unread-count', {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      const data = await res.json();
      const badge = document.getElementById('notificationBadge');
      if (badge) {
        if (data.count > 0) {
          badge.textContent = data.count > 99 ? '99+' : data.count;
          badge.style.display = 'flex';
        } else {
          badge.style.display = 'none';
        }
      }
    } catch (err) {
      console.error('Failed to update notification count:', err);
    }
  }

  // Initialize notification count on page load
  if (token) {
    updateNotificationCount();
    setInterval(updateNotificationCount, 30000); // Update every 30 seconds
  }

  // Expose for page scripts that call it
  window.updateNotificationCount = updateNotificationCount;

  // API helper function
  window.apiCall = async (url, options = {}) => {
    const defaultOptions = {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      }
    };
    
    const mergedOptions = {
      ...defaultOptions,
      ...options,
      headers: {
        ...defaultOptions.headers,
        ...options.headers
      }
    };

    // Remove Content-Type for FormData
    if (options.body instanceof FormData) {
      delete mergedOptions.headers['Content-Type'];
    }

    try {
      const res = await fetch(url, mergedOptions);
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Request failed');
      return data;
    } catch (err) {
      console.error('API Error:', err);
      throw err;
    }
  };

  // Format date helper
  window.formatDate = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { 
      year: 'numeric', 
      month: 'short', 
      day: 'numeric' 
    });
  };

  // Format status helper
  window.formatStatus = (status) => {
    const statusMap = {
      'Pending_CT': { text: 'Pending (CT)', class: 'warning' },
      'Pending_HOD': { text: 'Pending (HOD)', class: 'info' },
      'Pending_Dean': { text: 'Pending (Dean)', class: 'primary' },
      'Approved': { text: 'Approved', class: 'success' },
      'Rejected': { text: 'Rejected', class: 'danger' }
    };
    return statusMap[status] || { text: status, class: 'secondary' };
  };

  // Show loading spinner
  window.showLoading = (element) => {
    if (element) {
      element.innerHTML = '<div class="spinner"></div>';
    }
  };

  // Show error message
  window.showError = (message) => {
    if (window.Toastify) {
      Toastify({ 
        text: message, 
        duration: 4000, 
        gravity: 'top', 
        position: 'right', 
        backgroundColor: '#ef4444' 
      }).showToast();
    } else {
      alert(message);
    }
  };

  // Show success message
  window.showSuccess = (message) => {
    if (window.Toastify) {
      Toastify({ 
        text: message, 
        duration: 3000, 
        gravity: 'top', 
        position: 'right', 
        backgroundColor: '#22c55e' 
      }).showToast();
    }
  };

  // Get correct dashboard URL based on user role
  window.getDashboardURL = () => {
    const role = localStorage.getItem('userRole');
    const dashboardMap = {
      'student': 'dashboard',
      'teacher': 'teacher_dashboard',
      'employee': 'employee_dashboard',
      'hod': 'hod_dashboard',
      'dean': 'dean_dashboard',
      'admin': 'admin_dashboard'
    };
    return `/views/${dashboardMap[role] || 'dashboard'}.html`;
  };

  // Update all navigation links dynamically on page load
  window.updateNavigationLinks = () => {
    const dashboardURL = window.getDashboardURL();
    document.querySelectorAll('a.navbar-brand[href*="dashboard"], a[href="/views/dashboard.html"], a[href*="teacher_dashboard"], a[href*="hod_dashboard"], a[href*="employee_dashboard"], a[href*="dean_dashboard"], a[href*="admin_dashboard"]').forEach(link => {
      const href = link.getAttribute('href');
      // Only update if it's a dashboard link
      if (href && (href.includes('dashboard') || href === '/views/dashboard.html')) {
        link.setAttribute('href', dashboardURL);
      }
    });
  };

  // Call on page load
  document.addEventListener('DOMContentLoaded', window.updateNavigationLinks);
  window.updateNavigationLinks();

  // Logout function
  window.logout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('userRole');
    window.location.href = '/views/login.html';
  };

  // Check authentication
  if (token && window.location.pathname.includes('login.html')) {
    window.location.href = `/views/${userRole === 'student' ? 'dashboard' : userRole === 'teacher' ? 'teacher_dashboard' : userRole === 'employee' ? 'employee_dashboard' : userRole === 'hod' ? 'hod_dashboard' : userRole === 'dean' ? 'dean_dashboard' : 'admin_dashboard'}.html`;
  }
})();
