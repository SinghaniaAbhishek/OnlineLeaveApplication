const { validationResult } = require('express-validator');
const path = require('path');
const Leave = require('../models/Leave');
const User = require('../models/User');
const Notification = require('../models/Notification');

// helper to emit and persist notification
const notify = async (io, userId, message) => {
  const note = await Notification.create({ userId, message });
  // Emit to specific user room if they're connected
  io.to(`user_${userId.toString()}`).emit('notification', { 
    userId: userId.toString(), 
    message, 
    id: note._id.toString(), 
    dateSent: note.dateSent,
    isRead: false
  });
  // Also broadcast globally for simplicity (can be improved with user rooms)
  io.emit('notification', { 
    userId: userId.toString(), 
    message, 
    id: note._id.toString(), 
    dateSent: note.dateSent,
    isRead: false
  });
};

// POST /api/leave/apply
const applyLeave = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      const first = errors.array()[0];
      return res.status(400).json({ message: first ? `${first.param}: ${first.msg}` : 'Validation error', errors: errors.array() });
    }

    const applicant = await User.findById(req.user.id);
    if (!applicant) return res.status(404).json({ message: 'User not found' });

    const { leaveType, reason, startDate, endDate, attendancePercent } = req.body;
    const io = req.app.get('io');

  let leaveData = {
      applicantId: applicant._id,
      applicantRole: applicant.role === 'student' ? 'student' : (applicant.role === 'teacher' ? 'teacher' : 'employee'),
      leaveType,
      reason,
      startDate,
      endDate,
      status: 'Pending_CT',
      documentPath: req.file ? path.posix.join('/public/uploads', path.basename(req.file.path)) : undefined,
    };

    // Basic date order validation
    if (new Date(startDate) > new Date(endDate)) {
      return res.status(400).json({ message: 'endDate must be on or after startDate' });
    }

    // Set appropriate fields based on role
    if (applicant.role === 'student') {
      leaveData.studentId = applicant._id;
      leaveData.classTeacherId = applicant.classTeacherId;
      leaveData.hodId = applicant.hodId;
      leaveData.attendancePercent = attendancePercent;
      // Notify class teacher
      if (applicant.classTeacherId) await notify(io, applicant.classTeacherId, `${applicant.name} applied for leave.`);
    } else if (applicant.role === 'teacher' || applicant.role === 'employee' || applicant.role === 'hod') {
      // Teachers, Employees and HODs apply directly to Dean
      leaveData.hodId = applicant.hodId || null;
      leaveData.deanId = applicant.deanId;
      leaveData.pendingLeaves = Number(req.body.pendingLeaves ?? 0);
      leaveData.status = 'Pending_Dean';
      // Notify Dean
      if (applicant.deanId) await notify(io, applicant.deanId, `${applicant.name} applied for leave.`);
    }

    const leave = await Leave.create(leaveData);
    res.status(201).json({ message: 'Leave applied', leave });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// PATCH /api/leave/approve/:id
const approveLeave = async (req, res) => {
  try {
    const { id } = req.params;
    const { remarks } = req.body;
    const io = req.app.get('io');

    const leave = await Leave.findById(id).populate('applicantId', 'name email');
    if (!leave) return res.status(404).json({ message: 'Leave not found' });

    const applicantId = leave.applicantId?._id || leave.studentId;

    if (req.user.role === 'teacher') {
      if (leave.status !== 'Pending_CT') return res.status(400).json({ message: 'Invalid state' });
      leave.status = 'Pending_HOD';
      leave.classTeacherRemarks = remarks;
      await leave.save();
      if (leave.hodId) await notify(io, leave.hodId, 'Leave forwarded to HOD for approval.');
      if (applicantId) await notify(io, applicantId, 'Your leave was forwarded to HOD by Class Teacher.');
      return res.json({ message: 'Leave forwarded to HOD', leave });
    }

    if (req.user.role === 'hod') {
      if (leave.status !== 'Pending_HOD') return res.status(400).json({ message: 'Invalid state' });
      
      // Check if this is a student leave (needs only HOD approval) or teacher/employee leave (needs Dean approval)
      if (leave.applicantRole === 'student' || !leave.applicantRole) {
        // Student leave - HOD can approve directly
        leave.status = 'Approved';
        leave.hodRemarks = remarks;
        await leave.save();
        if (applicantId) await notify(io, applicantId, 'Your leave was approved by HOD.');
        return res.json({ message: 'Leave approved', leave });
      } else {
        // Teacher/Employee leave - forward to Dean
        leave.status = 'Pending_Dean';
        leave.hodRemarks = remarks;
        await leave.save();
        if (leave.deanId) await notify(io, leave.deanId, 'Leave forwarded to Dean for approval.');
        if (applicantId) await notify(io, applicantId, 'Your leave was forwarded to Dean by HOD.');
        return res.json({ message: 'Leave forwarded to Dean', leave });
      }
    }

    if (req.user.role === 'dean') {
      if (leave.status !== 'Pending_Dean') return res.status(400).json({ message: 'Invalid state' });
      leave.status = 'Approved';
      leave.deanRemarks = remarks;
      await leave.save();
      if (applicantId) await notify(io, applicantId, 'Your leave was approved by Dean.');
      return res.json({ message: 'Leave approved', leave });
    }

    return res.status(403).json({ message: 'Unauthorized to approve this leave' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// PATCH /api/leave/reject/:id
const rejectLeave = async (req, res) => {
  try {
    const { id } = req.params;
    const { rejectionReason, remarks } = req.body;
    const io = req.app.get('io');

    const leave = await Leave.findById(id).populate('applicantId', 'name email');
    if (!leave) return res.status(404).json({ message: 'Leave not found' });

    const applicantId = leave.applicantId?._id || leave.studentId;

    if (req.user.role === 'teacher' && leave.status === 'Pending_CT') {
      leave.status = 'Rejected';
      leave.classTeacherRemarks = remarks;
      leave.rejectionReason = rejectionReason;
      await leave.save();
      if (applicantId) await notify(io, applicantId, 'Your leave was rejected by Class Teacher.');
      return res.json({ message: 'Leave rejected by teacher', leave });
    }

    if (req.user.role === 'hod' && leave.status === 'Pending_HOD') {
      leave.status = 'Rejected';
      leave.hodRemarks = remarks;
      leave.rejectionReason = rejectionReason;
      await leave.save();
      if (applicantId) await notify(io, applicantId, 'Your leave was rejected by HOD.');
      return res.json({ message: 'Leave rejected by HOD', leave });
    }

    if (req.user.role === 'dean' && leave.status === 'Pending_Dean') {
      leave.status = 'Rejected';
      leave.deanRemarks = remarks;
      leave.rejectionReason = rejectionReason;
      await leave.save();
      if (applicantId) await notify(io, applicantId, 'Your leave was rejected by Dean.');
      return res.json({ message: 'Leave rejected by Dean', leave });
    }

    return res.status(400).json({ message: 'Invalid state or role' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/leave/list (student/teacher/employee's own leaves)
const getMyLeaves = async (req, res) => {
  try {
    // Support both old (studentId) and new (applicantId) fields
    const leaves = await Leave.find({
      $or: [
        { studentId: req.user.id },
        { applicantId: req.user.id }
      ]
    })
      .populate('studentId', 'name email')
      .populate('applicantId', 'name email')
      .populate('classTeacherId', 'name email')
      .populate('hodId', 'name email')
      .populate('deanId', 'name email')
      .sort({ createdAt: -1 });
    res.json(leaves);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/leave/pending (teacher/hod/dean pending leaves)
const getPendingLeaves = async (req, res) => {
  try {
    let query = {};
    if (req.user.role === 'teacher') {
      query = { classTeacherId: req.user.id, status: 'Pending_CT' };
    } else if (req.user.role === 'hod') {
      query = { hodId: req.user.id, status: 'Pending_HOD' };
    } else if (req.user.role === 'dean') {
      query = { deanId: req.user.id, status: 'Pending_Dean' };
    } else {
      return res.status(403).json({ message: 'Access denied' });
    }

    const leaves = await Leave.find(query)
      .populate('studentId', 'name email')
      .populate('applicantId', 'name email rollNo employeeId')
      .populate('classTeacherId', 'name email')
      .populate('hodId', 'name email')
      .populate('deanId', 'name email')
      .sort({ createdAt: -1 });
    res.json(leaves);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/leave/all (teacher/hod/dean all leaves they handled)
const getAllLeaves = async (req, res) => {
  try {
    let query = {};
    if (req.user.role === 'teacher') {
      query = { classTeacherId: req.user.id };
    } else if (req.user.role === 'hod') {
      query = { hodId: req.user.id };
    } else if (req.user.role === 'dean') {
      query = { deanId: req.user.id };
    } else {
      return res.status(403).json({ message: 'Access denied' });
    }

    const leaves = await Leave.find(query)
      .populate('studentId', 'name email')
      .populate('applicantId', 'name email rollNo employeeId')
      .populate('classTeacherId', 'name email')
      .populate('hodId', 'name email')
      .populate('deanId', 'name email')
      .sort({ createdAt: -1 });
    res.json(leaves);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// DELETE /api/leave/:id (delete leave - only if pending)
const deleteLeave = async (req, res) => {
  try {
    const { id } = req.params;
    const io = req.app.get('io');

    const leave = await Leave.findById(id);
    if (!leave) return res.status(404).json({ message: 'Leave not found' });

    // Check if user owns this leave
    const applicantId = leave.applicantId?.toString() || leave.studentId?.toString();
    if (applicantId !== req.user.id.toString()) {
      return res.status(403).json({ message: 'You can only delete your own leaves' });
    }

    // Only allow deletion if status is pending
    if (!['Pending_CT', 'Pending_HOD', 'Pending_Dean'].includes(leave.status)) {
      return res.status(400).json({ message: 'Cannot delete leave that has been processed' });
    }

    // Notify the next approver if needed
    if (leave.status === 'Pending_CT' && leave.classTeacherId) {
      await notify(io, leave.classTeacherId, 'A leave application was deleted.');
    } else if (leave.status === 'Pending_HOD' && leave.hodId) {
      await notify(io, leave.hodId, 'A leave application was deleted.');
    } else if (leave.status === 'Pending_Dean' && leave.deanId) {
      await notify(io, leave.deanId, 'A leave application was deleted.');
    }

    await Leave.findByIdAndDelete(id);
    res.json({ message: 'Leave deleted successfully' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/leave/stats (get statistics for dashboards)
const getLeaveStats = async (req, res) => {
  try {
    let matchQuery = {};
    
    if (req.user.role === 'student') {
      // Student sees only their own leaves
      matchQuery = { 
        $or: [
          { studentId: req.user.id },
          { applicantId: req.user.id }
        ]
      };
    } else if (req.user.role === 'teacher') {
      // Teacher sees only their own applied leaves (not student leaves they handle)
      matchQuery = { 
        $or: [
          { studentId: req.user.id },
          { applicantId: req.user.id }
        ]
      };
    } else if (req.user.role === 'hod') {
      // HOD sees only their own applied leaves (not leaves they approve)
      matchQuery = { 
        $or: [
          { studentId: req.user.id },
          { applicantId: req.user.id }
        ]
      };
    } else if (req.user.role === 'employee') {
      // Employee sees only their own applied leaves
      matchQuery = {
        $or: [
          { studentId: req.user.id },
          { applicantId: req.user.id }
        ]
      };
    } else if (req.user.role === 'dean') {
      // Dean sees only their own applied leaves (not leaves they approve)
      matchQuery = { 
        $or: [
          { studentId: req.user.id },
          { applicantId: req.user.id }
        ]
      };
    }

    const leaves = await Leave.find(matchQuery)
      .populate('studentId', 'name email')
      .populate('applicantId', 'name email')
      .sort({ appliedOn: -1 });
    
    const stats = {
      total: leaves.length,
      approved: leaves.filter(l => l.status === 'Approved').length,
      rejected: leaves.filter(l => l.status === 'Rejected').length,
      pendingCT: leaves.filter(l => l.status === 'Pending_CT').length,
      pendingHOD: leaves.filter(l => l.status === 'Pending_HOD').length,
      pendingDean: leaves.filter(l => l.status === 'Pending_Dean').length,
      monthly: {},
      monthlyData: [],
      attendance: 0,
      leavesByMonth: {},
      // New: month-wise total leave days
      monthlyDaysByMonth: {},
      monthlyDaysData: [],
      // New: per-month daily map (index 0 = day 1)
      monthlyDailyMap: {},
      predictionAlerts: [],
      studentStats: []
    };

    // Calculate monthly stats with proper date handling
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const currentYear = new Date().getFullYear();
    
    // Initialize all months with 0
    for (let i = 0; i < 12; i++) {
      stats.monthly[monthNames[i]] = 0;
    }

    // Helpers
    const daysInMonth = (y, mIdx) => new Date(y, mIdx + 1, 0).getDate();

    // Count leaves and sum days by month and mark daily arrays
    leaves.forEach(leave => {
      const start = new Date(leave.startDate || leave.appliedOn);
      const end = new Date(leave.endDate || leave.startDate || leave.appliedOn);

      // Iterate through each month overlapped by the leave
      let cur = new Date(start.getFullYear(), start.getMonth(), 1);
      const last = new Date(end.getFullYear(), end.getMonth(), 1);
      while (cur <= last) {
        const y = cur.getFullYear();
        const m = cur.getMonth();
        const month = monthNames[m];
        const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
        const dim = daysInMonth(y, m);

        // Update simple monthly count
        stats.monthly[month] = (stats.monthly[month] || 0) + 1;
        if (!stats.leavesByMonth[monthKey]) {
          stats.leavesByMonth[monthKey] = { month, year: y, count: 0, leaves: [] };
        }
        stats.leavesByMonth[monthKey].count++;
        stats.leavesByMonth[monthKey].leaves.push({
          id: leave._id,
          studentName: leave.studentId?.name || leave.applicantId?.name || 'Unknown',
          studentEmail: leave.studentId?.email || leave.applicantId?.email || '',
          leaveType: leave.leaveType,
          startDate: leave.startDate,
          endDate: leave.endDate,
          status: leave.status,
          appliedOn: leave.appliedOn
        });

        if (!stats.monthlyDaysByMonth[monthKey]) {
          stats.monthlyDaysByMonth[monthKey] = { month, year: y, days: 0 };
        }
        if (!stats.monthlyDailyMap[monthKey]) {
          stats.monthlyDailyMap[monthKey] = Array(dim).fill(0);
        }

        // Determine overlap for this month
        const startDay = (y === start.getFullYear() && m === start.getMonth()) ? start.getDate() : 1;
        const endDay = (y === end.getFullYear() && m === end.getMonth()) ? end.getDate() : dim;
        const span = Math.max(0, endDay - startDay + 1);
        stats.monthlyDaysByMonth[monthKey].days += span;
        for (let d = startDay; d <= endDay; d++) {
          stats.monthlyDailyMap[monthKey][d - 1] = 1; // mark day as on leave
        }

        // next month
        cur = new Date(y, m + 1, 1);
      }
    });

    // Convert to array and sort by date - only include months with data
    stats.monthlyData = Object.values(stats.leavesByMonth)
      .filter(item => item.count > 0)
      .sort((a, b) => {
        const dateA = new Date(a.year, monthNames.indexOf(a.month));
        const dateB = new Date(b.year, monthNames.indexOf(b.month));
        return dateA - dateB;
      });

    // Monthly leave days
    stats.monthlyDaysData = Object.values(stats.monthlyDaysByMonth)
      .filter(item => item.days > 0)
      .sort((a, b) => {
        const dateA = new Date(a.year, monthNames.indexOf(a.month));
        const dateB = new Date(b.year, monthNames.indexOf(b.month));
        return dateA - dateB;
      });

    // Calculate average attendance for students
    if (req.user.role === 'student' && leaves.length > 0) {
      const totalAtt = leaves.reduce((sum, l) => sum + (l.attendancePercent || 0), 0);
      stats.attendance = Math.round(totalAtt / leaves.length);
      
      // Prediction: Attendance below 75%
      if (stats.attendance < 75) {
        stats.predictionAlerts.push({
          type: 'warning',
          message: '⚠️ Attendance below 75%. Please meet your Class Teacher or HOD in person before applying for leave.',
          severity: 'high'
        });
      }
    }

    // Calculate pending leaves for teachers/employees/HODs (own leaves)
    if ((req.user.role === 'teacher' || req.user.role === 'employee' || req.user.role === 'hod') && leaves.length > 0) {
      const latestLeave = leaves.find(l => l.pendingLeaves !== undefined && l.pendingLeaves !== null);
      if (latestLeave) {
        stats.pendingLeaves = latestLeave.pendingLeaves;
        
        // Prediction: Low pending leaves
        if (stats.pendingLeaves < 5) {
          stats.predictionAlerts.push({
            type: 'warning',
            message: '⚠️ Low pending leaves left. Consult your Dean before applying for leave.',
            severity: 'medium'
          });
        }
      }
    }

    // For teacher and HOD, also include student-wise breakdown (for viewing student stats)
    if (req.user.role === 'teacher' || req.user.role === 'hod') {
      // Get students that this teacher/HOD handles
      const handledStudentsQuery = req.user.role === 'teacher' 
        ? { classTeacherId: req.user.id, studentId: { $ne: null } }
        : { hodId: req.user.id, studentId: { $ne: null } };
      
      const studentLeaves = await Leave.find(handledStudentsQuery)
        .populate('studentId', 'name email')
        .sort({ appliedOn: -1 });

      console.log(`[${req.user.role}] Found ${studentLeaves.length} student leaves for user ${req.user.id}`);

      const studentStats = {};
      studentLeaves.forEach(leave => {
        // Skip if no studentId
        if (!leave.studentId) {
          console.log(`Skipping leave ${leave._id} - no studentId`);
          return;
        }
        
        const studentId = leave.studentId._id.toString();
        if (!studentStats[studentId]) {
          studentStats[studentId] = {
            studentId: studentId,
            studentName: leave.studentId.name || 'Unknown',
            studentEmail: leave.studentId.email || '',
            totalLeaves: 0,
            approved: 0,
            rejected: 0,
            pending: 0,
            monthlyLeaves: {},
            monthlyDailyMap: {}
          };
        }
        studentStats[studentId].totalLeaves++;
        if (leave.status === 'Approved') studentStats[studentId].approved++;
        else if (leave.status === 'Rejected') studentStats[studentId].rejected++;
        else studentStats[studentId].pending++;
        
        const leaveDate = new Date(leave.appliedOn);
        const monthKey = `${leaveDate.getFullYear()}-${String(leaveDate.getMonth() + 1).padStart(2, '0')}`;
        if (!studentStats[studentId].monthlyLeaves[monthKey]) {
          studentStats[studentId].monthlyLeaves[monthKey] = 0;
        }
        studentStats[studentId].monthlyLeaves[monthKey]++;

        // Add daily map for student leaves
        const start = new Date(leave.startDate || leave.appliedOn);
        const end = new Date(leave.endDate || leave.startDate || leave.appliedOn);
        let cur = new Date(start.getFullYear(), start.getMonth(), 1);
        const last = new Date(end.getFullYear(), end.getMonth(), 1);
        while (cur <= last) {
          const y = cur.getFullYear();
          const m = cur.getMonth();
          const monthKey2 = `${y}-${String(m + 1).padStart(2, '0')}`;
          const dim = daysInMonth(y, m);

          if (!studentStats[studentId].monthlyDailyMap[monthKey2]) {
            studentStats[studentId].monthlyDailyMap[monthKey2] = Array(dim).fill(0);
          }

          const startDay = (y === start.getFullYear() && m === start.getMonth()) ? start.getDate() : 1;
          const endDay = (y === end.getFullYear() && m === end.getMonth()) ? end.getDate() : dim;
          for (let d = startDay; d <= endDay; d++) {
            studentStats[studentId].monthlyDailyMap[monthKey2][d - 1] = 1;
          }

          cur = new Date(y, m + 1, 1);
        }
      });
      stats.studentStats = Object.values(studentStats);
      console.log(`[${req.user.role}] Returning ${stats.studentStats.length} students in stats`);
    }

    res.json(stats);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

// GET /api/leave/student-stats/:studentId (get stats for a specific student)
const getStudentStats = async (req, res) => {
  try {
    const { studentId } = req.params;
    const leaves = await Leave.find({ studentId })
      .populate('studentId', 'name email')
      .sort({ appliedOn: -1 });

    const stats = {
      total: leaves.length,
      approved: leaves.filter(l => l.status === 'Approved').length,
      rejected: leaves.filter(l => l.status === 'Rejected').length,
      pendingCT: leaves.filter(l => l.status === 'Pending_CT').length,
      pendingHOD: leaves.filter(l => l.status === 'Pending_HOD').length,
      monthly: {},
      monthlyData: [],
      attendance: 0,
      leavesByMonth: {},
      monthlyDaysByMonth: {},
      monthlyDaysData: [],
      monthlyDailyMap: {}
    };

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const daysInMonth = (y, mIdx) => new Date(y, mIdx + 1, 0).getDate();
    
    // Initialize all months with 0
    for (let i = 0; i < 12; i++) {
      stats.monthly[monthNames[i]] = 0;
    }

    // Count leaves by month & daily map
    leaves.forEach(leave => {
      const start = new Date(leave.startDate || leave.appliedOn);
      const end = new Date(leave.endDate || leave.startDate || leave.appliedOn);
      // Iterate through each overlapped month
      let cur = new Date(start.getFullYear(), start.getMonth(), 1);
      const last = new Date(end.getFullYear(), end.getMonth(), 1);
      while (cur <= last) {
        const y = cur.getFullYear();
        const m = cur.getMonth();
        const month = monthNames[m];
        const monthKey = `${y}-${String(m + 1).padStart(2, '0')}`;
        const dim = daysInMonth(y, m);

        stats.monthly[month] = (stats.monthly[month] || 0) + 1;
        if (!stats.leavesByMonth[monthKey]) stats.leavesByMonth[monthKey] = { month, year: y, count: 0 };
        stats.leavesByMonth[monthKey].count++;

        if (!stats.monthlyDaysByMonth[monthKey]) stats.monthlyDaysByMonth[monthKey] = { month, year: y, days: 0 };
        if (!stats.monthlyDailyMap[monthKey]) stats.monthlyDailyMap[monthKey] = Array(dim).fill(0);

        const startDay = (y === start.getFullYear() && m === start.getMonth()) ? start.getDate() : 1;
        const endDay = (y === end.getFullYear() && m === end.getMonth()) ? end.getDate() : dim;
        const span = Math.max(0, endDay - startDay + 1);
        stats.monthlyDaysByMonth[monthKey].days += span;
        for (let d = startDay; d <= endDay; d++) stats.monthlyDailyMap[monthKey][d - 1] = 1;

        cur = new Date(y, m + 1, 1);
      }
    });

    // Convert to array and sort by date - only include months with data
    stats.monthlyData = Object.values(stats.leavesByMonth)
      .filter(item => item.count > 0)
      .sort((a, b) => {
        const dateA = new Date(a.year, monthNames.indexOf(a.month));
        const dateB = new Date(b.year, monthNames.indexOf(b.month));
        return dateA - dateB;
      });

    stats.monthlyDaysData = Object.values(stats.monthlyDaysByMonth)
      .filter(item => item.days > 0)
      .sort((a, b) => {
        const dateA = new Date(a.year, monthNames.indexOf(a.month));
        const dateB = new Date(b.year, monthNames.indexOf(b.month));
        return dateA - dateB;
      });

    // Calculate average attendance
    if (leaves.length > 0) {
      const totalAtt = leaves.reduce((sum, l) => sum + (l.attendancePercent || 0), 0);
      stats.attendance = Math.round(totalAtt / leaves.length);
    }

    res.json(stats);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: 'Server error' });
  }
};

module.exports = { applyLeave, approveLeave, rejectLeave, deleteLeave, getMyLeaves, getPendingLeaves, getAllLeaves, getLeaveStats, getStudentStats };