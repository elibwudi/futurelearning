import { User } from '../types';

const API_BASE = '/api';

const STORAGE_KEY_AUTH_TOKEN = 'cognitive_map_auth_user';

const STORAGE_KEY_JWT_TOKEN = 'cognitive_map_jwt_token';

export const apiCall = async (endpoint: string, options?: RequestInit) => {
  const url = `${API_BASE}${endpoint}`;
  const token = localStorage.getItem(STORAGE_KEY_JWT_TOKEN);
  const headers = new Headers(options?.headers || {});

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (options?.body && typeof options.body == 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const config = {
    ...options,
    headers,
  };
  try {
    const response = await fetch(url, config);
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(errorText || `Server Error (${response.status})`);
    }
    return await response.json();
  } catch (e: any) {
    let msg = e.message;
    try {
      const json = JSON.parse(e.message);
      if (json.error) {
        msg = json.error;
      }
    } catch {}
    console.error(`Auth API Failed [${endpoint}]:`, msg);
    throw new Error(msg);
  }
};

// 启动时校验登录状态（2026-12-11 修正）：原来只凭浏览器里残留的用户信息显示老师/管理员界面，
// 令牌其实已过期或无效（“看起来登录了管理员，实际没有登录”）。现在先检查令牌是否过期，
// 再向后台 /api/auth/me 确认；无效就清除残留信息，回到学生（匿名）界面。
const clearSession = () => {
  localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
  localStorage.removeItem(STORAGE_KEY_JWT_TOKEN);
};
export const validateSession = async (): Promise<User | null> => {
  const stored = getCurrentUser();
  const token = localStorage.getItem(STORAGE_KEY_JWT_TOKEN);
  if (!stored && !token) return null;
  if (!stored || !token) { clearSession(); return null; }
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.exp && payload.exp * 1000 < Date.now()) { clearSession(); return null; }
  } catch {
    clearSession();
    return null;
  }
  try {
    const r = await fetch(`${API_BASE}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
    if (r.status === 401 || r.status === 403) { clearSession(); return null; }
    if (r.ok) {
      const { user } = await r.json();
      if (user && user.role !== stored.role) { const merged = { ...stored, ...user }; localStorage.setItem(STORAGE_KEY_AUTH_TOKEN, JSON.stringify(merged)); return merged; }
    }
  } catch {
    /* 网络不可用：保持本地状态，后续请求失败时再处理 */
  }
  return stored;
};

export const getCurrentUser = (): User | null => {
  const stored = localStorage.getItem(STORAGE_KEY_AUTH_TOKEN);

  if (stored) {
    try {
      return JSON.parse(stored);
    } catch {
      localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
    }
  }
  return null;
};

export const login = async (username: string, password: string): Promise<User> => {
  const result = await apiCall('/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      username,
      password,
    }),
  });
  const { user, token } = result;
  localStorage.setItem(STORAGE_KEY_AUTH_TOKEN, JSON.stringify(user));

  if (token) {
    localStorage.setItem(STORAGE_KEY_JWT_TOKEN, token);
  }
  return user;
};

export const signup = async (username: string, password: string, name?: string, tempId?: string): Promise<User> => {
  const result = await apiCall('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({
      username,
      password,
      name,
      tempId,
    }),
  });
  const { user, token } = result;
  localStorage.setItem(STORAGE_KEY_AUTH_TOKEN, JSON.stringify(user));

  if (token) {
    localStorage.setItem(STORAGE_KEY_JWT_TOKEN, token);
  }
  return user;
};

export const logout = () => {
  localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
  localStorage.removeItem(STORAGE_KEY_JWT_TOKEN);
};
