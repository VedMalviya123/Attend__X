const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const multer = require('multer');

const app = express();
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const JWT_SECRET = process.env.JWT_SECRET || 'attendx-demo-secret-change-me';
if (process.env.NODE_ENV === 'production' && JWT_SECRET === 'attendx-demo-secret-change-me') {
  console.warn('WARNING: Set a strong JWT_SECRET environment variable for production.');
}

const ROOT = __dirname;
const DB_FILE = path.join(ROOT, 'attendx.db');
const FRONTEND_DIR = path.join(ROOT, '..', 'frontend');
const FACE_DIR = path.join(ROOT, 'uploads', 'faces');
fs.mkdirSync(FACE_DIR, { recursive: true });

const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    year INTEGER NOT NULL,
    face_image TEXT,
    registered_latitude REAL,
    registered_longitude REAL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS teachers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    teacher_id TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    department TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS attendance (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL,
    teacher_id TEXT,
    slot TEXT NOT NULL,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    distance_m REAL NOT NULL,
    face_verified INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    marked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

function seedStudent(studentId, password, name, department, year, faceImage) {
  const exists = db.prepare('SELECT id FROM students WHERE student_id = ?').get(studentId);
  if (!exists) {
    const hash = bcrypt.hashSync(password, 12);
    db.prepare(`INSERT INTO students
      (student_id, password_hash, name, department, year, face_image)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(studentId, hash, name, department, year, faceImage);
  }
}

function seedTeacher(teacherId, password, name, department) {
  const exists = db.prepare('SELECT id FROM teachers WHERE teacher_id = ?').get(teacherId);
  if (!exists) {
    const hash = bcrypt.hashSync(password, 12);
    db.prepare(`INSERT INTO teachers
      (teacher_id, password_hash, name, department)
      VALUES (?, ?, ?, ?)`)
      .run(teacherId, hash, name, department);
  }
}

seedStudent('266', 'abc', 'Sumit Tiwari', 'Paint Tech', 2026, 'student_266.jpg');
seedStudent('233', 'def', 'Ved Malviya', 'Mechanical Engineering', 2026, 'student_233.jpg');
seedStudent('267', 'ghi', 'Krishna Gupta', 'Paint Tech', 2026, 'student_267.jpg');
// Demo teacher carried over from the original frontend. Replace with real teacher data later.
seedTeacher('teacher001', '1234', 'Demo Teacher', 'Paint Tech');

app.use(express.json({ limit: '2mb' }));
// Face photos are intentionally NOT exposed as a public static directory.
// They are served only through an authenticated endpoint below.


function signToken(userId, role) {
  return jwt.sign({ userId, role }, JWT_SECRET, { expiresIn: '8h' });
}

function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired. Please log in again.' });
  }
}

function distanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = n => n * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function validCoordinates(lat, lon) {
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lon)) &&
    Number(lat) >= -90 && Number(lat) <= 90 && Number(lon) >= -180 && Number(lon) <= 180;
}

// Attendance schedule is controlled by the SERVER clock, not the student's device clock.
// All scheduled times are interpreted as Asia/Kolkata (IST, UTC+05:30).
const ATTENDANCE_SLOTS = [
  { id: 'slot-1000', label: '10:00 AM – 11:00 AM', start: '10:00', end: '10:30' },
  { id: 'slot-1100', label: '11:00 AM – 12:00 PM', start: '11:00', end: '11:30' },
  { id: 'slot-1200', label: '12:00 PM – 1:00 PM', start: '12:00', end: '12:30' },
  { id: 'slot-1300', label: '1:00 PM – 2:00 PM', start: '13:00', end: '13:30' },
  { id: 'slot-1400', label: '2:00 PM – 3:00 PM', start: '14:00', end: '14:30' },
  { id: 'slot-1600', label: '4:00 PM – 5:00 PM', start: '16:00', end: '16:30' }
];

function istDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(date);
}

function slotTimesForToday(slot, now = new Date()) {
  const date = istDateString(now);
  return {
    startMs: new Date(`${date}T${slot.start}:00+05:30`).getTime(),
    endMs: new Date(`${date}T${slot.end}:00+05:30`).getTime()
  };
}

function getSlotState(slot, now = new Date()) {
  const { startMs, endMs } = slotTimesForToday(slot, now);
  const nowMs = now.getTime();
  if (nowMs < startMs) return 'locked';
  if (nowMs < endMs) return 'open';
  return 'closed';
}

function getSchedule(now = new Date()) {
  return ATTENDANCE_SLOTS.map(slot => {
    const { startMs, endMs } = slotTimesForToday(slot, now);
    return {
      id: slot.id,
      label: slot.label,
      startMs,
      endMs,
      state: getSlotState(slot, now)
    };
  });
}

app.post('/api/login', (req, res) => {
  const { role, id, password } = req.body || {};
  if (!['student', 'teacher'].includes(role) || !id || typeof password !== 'string') {
    return res.status(400).json({ error: 'Role, ID and password are required.' });
  }

  const table = role === 'student' ? 'students' : 'teachers';
  const idField = role === 'student' ? 'student_id' : 'teacher_id';
  const user = db.prepare(`SELECT * FROM ${table} WHERE ${idField} = ?`).get(String(id).trim());
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: 'Invalid ID or password.' });
  }

  const profile = role === 'student'
    ? {
        id: user.student_id,
        name: user.name,
        department: user.department,
        year: user.year,
        faceImage: user.face_image,
        hasRegisteredLocation: user.registered_latitude !== null && user.registered_longitude !== null
      }
    : {
        id: user.teacher_id,
        name: user.name,
        department: user.department
      };

  res.json({ token: signToken(user[role === 'student' ? 'student_id' : 'teacher_id'], role), role, profile });
});

app.get('/api/me', auth, (req, res) => {
  if (req.user.role === 'student') {
    const s = db.prepare(`SELECT student_id, name, department, year, face_image,
      registered_latitude, registered_longitude FROM students WHERE student_id = ?`).get(req.user.userId);
    if (!s) return res.status(404).json({ error: 'Student not found.' });
    return res.json({
      role: 'student',
      profile: {
        id: s.student_id,
        name: s.name,
        department: s.department,
        year: s.year,
        faceImage: s.face_image,
        hasRegisteredLocation: s.registered_latitude !== null && s.registered_longitude !== null
      }
    });
  }

  const t = db.prepare('SELECT teacher_id, name, department FROM teachers WHERE teacher_id = ?').get(req.user.userId);
  if (!t) return res.status(404).json({ error: 'Teacher not found.' });
  res.json({ role: 'teacher', profile: { id: t.teacher_id, name: t.name, department: t.department } });
});

app.post('/api/student/location', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Student access only.' });
  const { latitude, longitude } = req.body || {};
  if (!validCoordinates(latitude, longitude)) return res.status(400).json({ error: 'Valid latitude and longitude are required.' });

  db.prepare(`UPDATE students SET registered_latitude = ?, registered_longitude = ? WHERE student_id = ?`)
    .run(Number(latitude), Number(longitude), req.user.userId);

  res.json({ ok: true, message: 'Device location saved for this demo student.' });
});

app.get('/api/student/photo', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Student access only.' });
  const s = db.prepare('SELECT face_image FROM students WHERE student_id = ?').get(req.user.userId);
  if (!s || !s.face_image) return res.status(404).json({ error: 'Face photo not found.' });
  const filePath = path.join(FACE_DIR, s.face_image);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Face photo file not found.' });
  res.sendFile(filePath);
});

app.get('/api/attendance/schedule', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Student access only.' });

  // The client receives the server's current timestamp and pre-calculated windows.
  // It must never use the device clock to decide whether a slot is open.
  const now = new Date();
  const today = istDateString(now);
  const markedRows = db.prepare(`
    SELECT slot, status FROM attendance
    WHERE student_id = ? AND substr(marked_at, 1, 10) = ?
  `).all(req.user.userId, today);

  // Only a successfully recorded attendance locks the slot. A rejected attempt
  // (for example, failed GPS/face verification) can still be retried.
  const markedSlots = new Set(
    markedRows.filter(row => row.status === 'present').map(row => row.slot)
  );

  const schedule = getSchedule(now).map(slot => ({
    ...slot,
    marked: markedSlots.has(slot.label)
  }));

  res.json({
    serverTimeMs: now.getTime(),
    timeZone: 'Asia/Kolkata',
    schedule
  });
});

app.get('/api/attendance/student', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Student access only.' });
  const rows = db.prepare(`SELECT id, slot, distance_m AS distanceMeters, face_verified AS faceVerified,
    status, marked_at AS markedAt FROM attendance WHERE student_id = ? ORDER BY id DESC`).all(req.user.userId);
  res.json(rows);
});

app.post('/api/attendance', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error: 'Student access only.' });
  const { slot, latitude, longitude, faceVerified } = req.body || {};
  if (!slot || !validCoordinates(latitude, longitude)) {
    return res.status(400).json({ error: 'Slot and valid device coordinates are required.' });
  }

  // Server-side time gate: a student cannot unlock a slot by changing the
  // date/time on their phone. The server clock is the only authority.
  const scheduledSlot = ATTENDANCE_SLOTS.find(s => s.id === slot || s.label === slot);
  if (!scheduledSlot) {
    return res.status(400).json({ error: 'Invalid attendance slot.' });
  }
  const now = new Date();
  const state = getSlotState(scheduledSlot, now);
  if (state !== 'open') {
    const { startMs, endMs } = slotTimesForToday(scheduledSlot, now);
    return res.status(403).json({
      error: state === 'locked'
        ? 'This attendance slot is locked until its scheduled start time.'
        : 'This attendance slot has closed.',
      serverTimeMs: now.getTime(),
      startMs,
      endMs
    });
  }

  // Prevent the same student from marking the same slot more than once today.
  const today = istDateString(now);
  const alreadyMarked = db.prepare(`
    SELECT id FROM attendance
    WHERE student_id = ? AND slot = ? AND status = 'present'
      AND substr(marked_at, 1, 10) = ?
  `).get(req.user.userId, scheduledSlot.label, today);
  if (alreadyMarked) {
    return res.status(409).json({ error: 'Attendance for this slot has already been marked.' });
  }

  const student = db.prepare(`SELECT registered_latitude, registered_longitude FROM students WHERE student_id = ?`).get(req.user.userId);
  if (!student) return res.status(404).json({ error: 'Student not found.' });

  // For the prototype, first attendance use can establish the student's device location.
  if (student.registered_latitude === null || student.registered_longitude === null) {
    db.prepare(`UPDATE students SET registered_latitude = ?, registered_longitude = ? WHERE student_id = ?`)
      .run(Number(latitude), Number(longitude), req.user.userId);
    student.registered_latitude = Number(latitude);
    student.registered_longitude = Number(longitude);
  }

  const distance = distanceMeters(
    student.registered_latitude,
    student.registered_longitude,
    Number(latitude),
    Number(longitude)
  );

  const GPS_RADIUS_METERS = 100;
  const gpsOk = distance <= GPS_RADIUS_METERS;
  const faceOk = faceVerified === true;
  const status = gpsOk && faceOk ? 'present' : 'rejected';

  const result = db.prepare(`INSERT INTO attendance
    (student_id, slot, latitude, longitude, distance_m, face_verified, status)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(req.user.userId, scheduledSlot.label, Number(latitude), Number(longitude), distance, faceOk ? 1 : 0, status);

  res.json({
    ok: status === 'present',
    attendanceId: result.lastInsertRowid,
    status,
    distanceMeters: Math.round(distance * 100) / 100,
    gpsVerified: gpsOk,
    faceVerified: faceOk,
    message: status === 'present'
      ? 'Attendance marked successfully.'
      : 'Attendance rejected. GPS and face verification are both required.'
  });
});

app.get('/api/teacher/attendance', auth, (req, res) => {
  if (req.user.role !== 'teacher') return res.status(403).json({ error: 'Teacher access only.' });
  const rows = db.prepare(`SELECT a.id, a.student_id AS studentId, s.name, s.department, a.slot,
    a.distance_m AS distanceMeters, a.face_verified AS faceVerified, a.status, a.marked_at AS markedAt
    FROM attendance a LEFT JOIN students s ON s.student_id = a.student_id
    ORDER BY a.id DESC`).all();
  res.json(rows);
});

// Optional face-photo upload endpoint for future student registration.
const upload = multer({
  storage: multer.diskStorage({
    destination: FACE_DIR,
    filename: (req, file, cb) => cb(null, `${Date.now()}-${crypto.randomUUID()}${path.extname(file.originalname)}`)
  }),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp)$/.test(file.mimetype))
});

app.post('/api/student/:id/face', auth, upload.single('face'), (req, res) => {
  if (req.user.role !== 'student' || req.user.userId !== req.params.id) {
    if (req.file) fs.unlinkSync(req.file.path);
    return res.status(403).json({ error: 'You can only upload your own face photo.' });
  }
  if (!req.file) return res.status(400).json({ error: 'Image file is required.' });
  db.prepare('UPDATE students SET face_image = ? WHERE student_id = ?').run(req.file.filename, req.params.id);
  res.json({ ok: true, faceImage: req.file.filename });
});

// Serve the existing frontend from the same server.
app.use(express.static(FRONTEND_DIR));
app.get(/.*/, (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API endpoint not found.' });
  res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`AttendX running on ${HOST}:${PORT}`);
  console.log('Demo student IDs: 266 / abc, 233 / def, 267 / ghi');
  console.log('Demo teacher ID: teacher001 / 1234');
});
