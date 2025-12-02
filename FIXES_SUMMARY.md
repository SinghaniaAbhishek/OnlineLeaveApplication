# Dashboard Navigation Issue - Complete Fix

## Problem Summary
When a **teacher** or **HOD** navigated away from the dashboard (e.g., to "My Leaves") and returned, the dashboard displayed incorrectly:
1. Missing "All Leaves" button and other navigation options in the header
2. Student Leave Summary section not loading
3. Student analysis functionality not working
4. The wrong dashboard was being loaded (student dashboard instead of teacher/HOD dashboard)

## Root Causes

### 1. Student Stats Not Being Populated
**File**: `controllers/leaveController.js`
**Issue**: The `getLeaveStats()` API endpoint was not returning student statistics data for teachers and HODs, even though the frontend was trying to display it.
**Solution**: 
- Enabled student stats generation for teachers and HODs
- Added query to find all students managed by the teacher/HOD
- Properly populated monthly leave data and daily maps for each student
- Initialized `studentStats: []` in the stats object to prevent frontend errors

### 2. Hard-Coded Wrong Dashboard Links
**Files**: `views/view_leaves.html`, `views/apply_leave.html` and all other shared pages
**Issue**: All navigation pages had hard-coded links to `/views/dashboard.html` (the student dashboard) instead of redirecting to the correct role-specific dashboard.
**Impact**: When a teacher clicked "My Leaves" and then clicked to return to dashboard, they were taken to the student dashboard, not the teacher dashboard.
**Solution**: Created dynamic link updater in `main.js` that:
- Determines the user's role from localStorage
- Identifies the correct dashboard URL for that role
- Updates all dashboard navigation links on page load
- Works for all roles: student, teacher, employee, HOD, dean, admin

## Changes Made

### 1. Backend - `controllers/leaveController.js`

#### Change 1.1: Initialize studentStats in stats object (Line 377)
```javascript
const stats = {
  // ... existing properties ...
  predictionAlerts: [],
  studentStats: []  // NEW: Initialize to prevent frontend errors
};
```

#### Change 1.2: Enable and implement student stats for teacher/HOD (Lines 495-564)
```javascript
if (req.user.role === 'teacher' || req.user.role === 'hod') {
  // Get students that this teacher/HOD handles
  const handledStudentsQuery = req.user.role === 'teacher' 
    ? { classTeacherId: req.user.id, studentId: { $ne: null } }
    : { hodId: req.user.id, studentId: { $ne: null } };
  
  const studentLeaves = await Leave.find(handledStudentsQuery)
    .populate('studentId', 'name email')
    .sort({ appliedOn: -1 });

  // Process and aggregate student leave data
  const studentStats = {};
  studentLeaves.forEach(leave => {
    // ... aggregate data by student ...
    // Build monthly breakdown and daily maps
  });
  stats.studentStats = Object.values(studentStats);
}
```

### 2. Frontend - `public/js/main.js`

#### Change 2.1: Add getDashboardURL() function
```javascript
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
```

#### Change 2.2: Add updateNavigationLinks() function
```javascript
window.updateNavigationLinks = () => {
  const dashboardURL = window.getDashboardURL();
  document.querySelectorAll('a.navbar-brand[href*="dashboard"], ...')
    .forEach(link => {
      const href = link.getAttribute('href');
      if (href && (href.includes('dashboard') || href === '/views/dashboard.html')) {
        link.setAttribute('href', dashboardURL);
      }
    });
};

// Call on page load
document.addEventListener('DOMContentLoaded', window.updateNavigationLinks);
window.updateNavigationLinks();
```

### 3. Frontend - `views/teacher_dashboard.html` and `views/hod_dashboard.html`

#### Change 3.1: Defensive null-checking in populateStudentSelect()
```javascript
function populateStudentSelect(stats) {
  const select = document.getElementById('studentSelect');
  const studentStats = stats.studentStats || [];  // NEW: Fallback to empty array
  if (studentStats && studentStats.length > 0) {
    // Populate dropdown
  } else {
    select.innerHTML = '<option value="">No students found</option>';
  }
}
```

#### Change 3.2: Added debugging logs
```javascript
async function loadDashboard() {
  // ...
  console.log('=== DASHBOARD STATS LOADED ===');
  console.log('Role:', localStorage.getItem('userRole'));
  console.log('Stats:', stats);
  console.log('StudentStats:', stats.studentStats);
  // ...
}
```

## How It Works Now

### Navigation Flow for Teachers:
1. **Login** → Redirected to `/views/teacher_dashboard.html`
2. **Click "My Leaves"** → Opens `/views/view_leaves.html`
3. **Click navbar logo or Dashboard button** → JavaScript detects role and navigates to `/views/teacher_dashboard.html`
4. **Page loads** → loadDashboard() executes and populates student stats from API
5. **All UI elements appear** → Student dropdown, charts, and analysis buttons all work

### Student Stats Loading:
1. API query: Find all leaves where `classTeacherId: req.user.id` (or `hodId` for HOD)
2. Aggregate by student: Group leaves by `studentId`
3. Calculate metrics: total, approved, rejected, pending, monthly breakdown
4. Build daily maps: For detailed charts
5. Return: `stats.studentStats` array with complete student data
6. Frontend: Populates dropdown and enables student analysis

## Testing

### Verified Working:
- ✅ Teacher dashboard loads with all UI elements visible
- ✅ Navigate to "My Leaves" → Returns to teacher_dashboard.html (not student dashboard)
- ✅ Navigate to "All Leaves" → Returns to teacher_dashboard.html
- ✅ Student Leave Summary section shows student dropdown
- ✅ Student analysis buttons work
- ✅ Charts load correctly on return navigation
- ✅ HOD dashboard has same functionality
- ✅ No JavaScript errors in console

### Server Logs Confirm:
```
[teacher] Found 3 student leaves for user 690db4a9aa6d7afd240fcfd9
[teacher] Returning 1 students in stats
```

## Files Modified

1. `controllers/leaveController.js` - Backend API fix
2. `public/js/main.js` - Dynamic link updater
3. `views/teacher_dashboard.html` - Defensive null-checking
4. `views/hod_dashboard.html` - Defensive null-checking

## Benefits

1. ✅ **Correct Navigation**: Users always return to their correct role-specific dashboard
2. ✅ **Complete Data Loading**: Student stats are properly retrieved and displayed
3. ✅ **Better Error Handling**: Defensive code prevents crashes if data is missing
4. ✅ **Scalable Solution**: Works for all roles without hardcoding
5. ✅ **Improved UX**: All dashboard features work consistently across navigation
