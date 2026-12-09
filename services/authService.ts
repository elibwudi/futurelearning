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
