# AttendX — connected frontend + backend

## What is included
- Node.js + Express backend
- SQLite database (`backend/attendx.db`, created automatically)
- 3 student records seeded from the supplied data
- Demo teacher account carried over from the original frontend
- Password hashing with bcrypt
- JWT login sessions
- Student profile API
- Device GPS registration/verification
- Attendance records
- Uploaded face-photo storage
- Existing `index.html` connected to the backend

## Run it
1. Install Node.js (LTS).
2. Open a terminal in `AttendX/backend`.
3. Run:
   `npm install`
4. Run:
   `npm start`
5. Open `http://localhost:3000`.

## Demo logins
- Student 266 / abc
- Student 233 / def
- Student 267 / ghi
- Teacher teacher001 / 1234

## Important prototype note
The current camera flow is still a prototype. It opens the camera and uses a demo verification timer; it does NOT perform real biometric face matching yet. The stored face photos are prepared for a later real face/liveness module.

For the prototype, if a student's registered GPS is empty, the first successful attendance request establishes that device location. For a real deployment, an administrator should set a fixed classroom/campus geofence instead of letting a student establish it.

## Main API
- `POST /api/login`
- `GET /api/me`
- `POST /api/student/location`
- `POST /api/attendance`
- `GET /api/attendance/student`
- `GET /api/teacher/attendance`
- `POST /api/student/:id/face`


## Face verification
The student attendance flow now performs browser-side face matching. After login, AttendX loads the registered face photo for the authenticated student ID, extracts a face descriptor, extracts a descriptor from the live camera frame, and compares them. A mismatch stops attendance and shows “Face does not match the registered photo. Please retry.” A successful match proceeds to the attendance API and shows “Attendance marked as present” when GPS also passes.

The face matching library and model weights are loaded from the jsDelivr CDN, so the browser needs internet access for the first face-verification step. The implementation uses @vladmandic/face-api.
