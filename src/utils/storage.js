import { INITIAL_SCHOOL_PROFILE, INITIAL_CLASSES, INITIAL_STUDENTS, INITIAL_ATTENDANCE } from '../data/initialData';
import { 
  syncSchoolProfileToCloud, 
  syncClassesToCloud, 
  syncStudentsToCloud, 
  syncAttendanceToCloud,
  syncGradesToCloud
} from '../firebase';

const KEYS = {
  SCHOOL: 'mts_school_profile',
  CLASSES: 'mts_classes',
  STUDENTS: 'mts_students',
  ATTENDANCE: 'mts_attendance',
  GRADES: 'mts_grades',
};

// Safe wrapper for localStorage writes so QuotaExceededError / Safari Private Mode never blocks Cloud sync
export const safeSetLocalStorage = (key, value) => {
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    localStorage.setItem(key, serialized);
    return true;
  } catch (err) {
    console.warn(`LocalStorage write skipped for "${key}":`, err?.name || err?.message);
    return false;
  }
};

// Free up the 5MB iOS/WebKit localStorage quota previously consumed by mts_attendance & stale drafts
export const cleanupLegacyAttendanceCache = () => {
  try {
    localStorage.removeItem(KEYS.ATTENDANCE);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 7);
    const cutoffStr = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('mts_draft_absensi_')) {
        const match = k.match(/_(\d{4}-\d{2}-\d{2})$/);
        if (match && match[1] < cutoffStr) {
          keysToRemove.push(k);
        }
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch (err) {
    console.warn("Cleanup local cache skipped:", err);
  }
};

// Always returns YYYY-MM-DD in local time (WIB UTC+7) without timezone shift bugs
export const getTodayDateString = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const getSchoolProfile = () => {
  try {
    const data = localStorage.getItem(KEYS.SCHOOL);
    if (!data) return INITIAL_SCHOOL_PROFILE;
    const profile = JSON.parse(data);
    if (profile.tahunAjaran === '2025/2026') {
      profile.tahunAjaran = '2026/2027';
      safeSetLocalStorage(KEYS.SCHOOL, profile);
    }
    return profile;
  } catch (err) {
    return INITIAL_SCHOOL_PROFILE;
  }
};

export const saveSchoolProfile = async (profile) => {
  safeSetLocalStorage(KEYS.SCHOOL, profile);
  await syncSchoolProfileToCloud(profile);
};

export const getClasses = () => {
  try {
    const data = localStorage.getItem(KEYS.CLASSES);
    if (!data) return INITIAL_CLASSES;
    const stored = JSON.parse(data);
    let updated = false;
    const updatedStored = stored.map(c => {
      const init = INITIAL_CLASSES.find(ic => ic.id === c.id);
      if (init && (c.waliKelas !== init.waliKelas || c.nama !== init.nama)) {
        updated = true;
        return { ...c, waliKelas: init.waliKelas, nama: init.nama };
      }
      return c;
    });

    if (updated) {
      safeSetLocalStorage(KEYS.CLASSES, updatedStored);
    }
    return updatedStored;
  } catch (err) {
    return INITIAL_CLASSES;
  }
};

export const saveClasses = async (classes) => {
  safeSetLocalStorage(KEYS.CLASSES, classes);
  await syncClassesToCloud(classes);
};

export const sortStudentsAlphabetically = (studentsList) => {
  if (!Array.isArray(studentsList)) return [];
  return [...studentsList].sort((a, b) => {
    // 1. Urutkan berdasarkan Kelas terlebih dahulu (7A, 7B, ... 9E)
    const classA = (a.kelas || '').trim();
    const classB = (b.kelas || '').trim();
    const classComp = classA.localeCompare(classB, 'id', { numeric: true, sensitivity: 'base' });
    if (classComp !== 0) return classComp;

    // 2. Urutkan berdasarkan Abjad Nama Siswa (A s/d Z)
    const nameA = (a.nama || '').trim();
    const nameB = (b.nama || '').trim();
    const nameComp = nameA.localeCompare(nameB, 'id', { sensitivity: 'base' });
    if (nameComp !== 0) return nameComp;

    // 3. Fallback jika nama sama: urutkan berdasarkan NIS
    const nisA = (a.nis || '').trim();
    const nisB = (b.nis || '').trim();
    return nisA.localeCompare(nisB, 'id', { numeric: true });
  });
};

export const getStudents = () => {
  try {
    const data = localStorage.getItem(KEYS.STUDENTS);
    if (!data) return [];
    return sortStudentsAlphabetically(JSON.parse(data));
  } catch (err) {
    return [];
  }
};

export const saveStudents = async (students) => {
  const sorted = sortStudentsAlphabetically(students);
  safeSetLocalStorage(KEYS.STUDENTS, sorted);
  await syncStudentsToCloud(sorted);
};

export const getAttendance = () => {
  return INITIAL_ATTENDANCE;
};

export const saveAttendance = async (records, targetDate, classId) => {
  await syncAttendanceToCloud(records, classId, targetDate);
};

export const getGrades = () => {
  try {
    const data = localStorage.getItem(KEYS.GRADES);
    if (!data) return {};
    return JSON.parse(data);
  } catch (err) {
    return {};
  }
};

export const saveGradeForClassSubject = async (classId, mapelId, semester, gradeData) => {
  const currentGrades = getGrades();
  const docId = `${classId}_${mapelId}_${semester}`;
  const updatedDoc = {
    ...gradeData,
    classId,
    mapelId,
    semester,
    updatedAt: new Date().toISOString()
  };
  const updatedGrades = {
    ...currentGrades,
    [docId]: updatedDoc
  };
  safeSetLocalStorage(KEYS.GRADES, updatedGrades);
  try {
    await syncGradesToCloud(classId, mapelId, semester, updatedDoc);
  } catch (err) {
    console.warn("Could not sync grade to cloud immediately:", err);
  }
  return updatedGrades;
};

export const resetDataToDefault = () => {
  console.warn("Reset to default has been disabled to prevent accidental loss of school database.");
};

export const exportFullBackup = (liveAttendance = []) => {
  const backup = {
    schoolProfile: getSchoolProfile(),
    classes: getClasses(),
    students: getStudents(),
    attendance: Array.isArray(liveAttendance) && liveAttendance.length > 0 ? liveAttendance : getAttendance(),
    grades: getGrades(),
    exportedAt: new Date().toISOString()
  };
  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(backup, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute("href", dataStr);
  downloadAnchor.setAttribute("download", `backup-absensi-mts-darussalam-${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
};

