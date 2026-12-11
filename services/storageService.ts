import { Course, User, UserProgress } from '../types';
import { apiCall } from './authService';

export const checkBackendHealth = async (): Promise<{
  success: boolean;
  message: string;
}> => {
  try {
    await apiCall('/health');
    return {
      success: true,
      message: '后端连接正常',
    };
  } catch {
    return {
      success: false,
      message: '连接失败',
    };
  }
};

export const initDB = async () => {
  await checkBackendHealth();
};

export const getCourses = async (userId?: string, role?: string): Promise<Course[]> => apiCall('/courses');

export const getCourseById = async (id: string, userId?: string, role?: string): Promise<Course> =>
  apiCall(`/courses/${id}`);

export const toggleCourseVisibility = async (courseId: string, hidden: boolean) => {
  await apiCall(`/courses/${courseId}/visibility`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      hidden,
    }),
  });
};

export const saveCourse = async (course: Course, userId?: string, role?: string) => {
  await apiCall('/courses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ...course,
      userId,
      role,
    }),
  });
};

export const deleteCourse = async (courseId: string, userId?: string, role?: string) => {
  await apiCall(`/courses/${courseId}`, {
    method: 'DELETE',
  });
};

export const getUsers = async (): Promise<User[]> => await apiCall('/users');

export const createUser = async (userData: { username: string; password: string; name: string; role: string }) => {
  await apiCall('/users', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(userData),
  });
};

export const deleteUser = async (userId: string) => {
  await apiCall(`/users/${userId}`, {
    method: 'DELETE',
  });
};

export const resetUserPassword = async (userId: string, password: string) => {
  await apiCall(`/users/${userId}/password`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      password,
    }),
  });
};

export const updateMyPassword = async (userId: string, oldPassword: string, newPassword: string) => {
  await apiCall(`/users/${userId}/password`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      password: newPassword,
      oldPassword,
    }),
  });
};

export const getUserProgress = async (userId: string, courseId: string): Promise<UserProgress> =>
  await apiCall(`/progress/${userId}/${courseId}`);

// 返回服务器按知识点合并后的进度（2026-12-11）；旧服务器无此字段时返回 null
export const saveUserProgress = async (userId: string, courseId: string, progress: UserProgress): Promise<UserProgress | null> => {
  const res: any = await apiCall('/progress', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      userId,
      courseId,
      data: progress,
    }),
  });
  return res && res.data && typeof res.data === 'object' ? res.data : null;
};

const STORAGE_KEY_USER_ID = 'cognitive_map_identity_FINAL_SECURE_v1';

const ADJECTIVES = [
  '充满好奇的',
  '勤奋的',
  '坚毅的',
  '快乐的',
  '聪明的',
  '勇敢的',
  '专注的',
  '富有创意的',
  '不知疲倦的',
  '闪光的',
  '积极的',
  '乐观的',
  '深思熟虑的',
  '锐意进取的',
];

const NOUNS = ['探索者', '追梦人', '学习家', '思考者', '挑战者', '航海家', '攀登者', '发明家', '阅读者', '实践家'];

const generateRandomName = () => {
  const adj = ADJECTIVES[Math.floor(Math.random() * ADJECTIVES.length)];
  const noun = NOUNS[Math.floor(Math.random() * NOUNS.length)];
  return `${adj}${noun}`;
};

const generateUUID = () => 'user_' + Date.now().toString(36) + Math.random().toString(36).substr(2, 5);

export const getAnonymousUser = (): User => {
  let identityStr = localStorage.getItem(STORAGE_KEY_USER_ID);
  let identity: any;
  let needReset = false;

  if (identityStr) {
    try {
      identity = JSON.parse(identityStr);
      if (!identity.id || !identity.id.startsWith('user_')) {
        needReset = true;
      }
    } catch {
      needReset = true;
    }
  } else needReset = true;

  if (needReset) {
    identity = {
      id: generateUUID(),
      name: generateRandomName(),
    };
    localStorage.setItem(STORAGE_KEY_USER_ID, JSON.stringify(identity));
  }
  return {
    id: identity.id,
    name: identity.name,
    role: 'student',
  };
};

export const getCachedContent = async (courseId: string, nodeId: string, type: string): Promise<string | null> => {
  try {
    const result = await apiCall(`/cache/${courseId}/${nodeId}/${type}`);
    return result.found ? result.data : null;
  } catch {
    return null;
  }
};

export const saveCachedContent = async (
  courseId: string,
  nodeId: string,
  type: string,
  data: string,
  userId?: string,
  role?: string,
) => {
  try {
    await apiCall('/cache', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        courseId,
        nodeId,
        type,
        data,
        userId,
        role,
      }),
    });
  } catch (e) {
    console.error('Cache save failed:', e);
  }
};
