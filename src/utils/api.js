const envApiUrl = import.meta.env?.VITE_API_URL;
const rawBaseUrl =
  envApiUrl !== undefined && envApiUrl !== ''
    ? envApiUrl
    : import.meta.env?.PROD
      ? ''
      : 'http://localhost:5000';
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, { status = 0, isNetworkError = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = {
    'Content-Type': 'application/json',
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the server. Please verify the backend is running and check your network connection.',
      { status: 0, isNetworkError: true }
    );
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      payload?.error ||
      `Request failed with status ${response.status}.`;
    throw new ApiError(message, {
      status: response.status,
      isNetworkError: false,
    });
  }

  return payload;
}

export function loginApi({ phone, password }) {
  return request('/api/auth/login', {
    method: 'POST',
    body: { phone, password },
  });
}

export function registerApi({ name, phone, password, role }) {
  return request('/api/auth/register', {
    method: 'POST',
    body: { name, phone, password, role },
  });
}

export function getMeApi(token) {
  return request('/api/auth/me', {
    method: 'GET',
    token,
  });
}

export function fetchTasksApi(token) {
  return request('/api/tasks', {
    method: 'GET',
    token,
  });
}

export function updateTaskStatusApi(taskId, status, token) {
  return request(`/api/tasks/${encodeURIComponent(taskId)}/status`, {
    method: 'PATCH',
    body: { status },
    token,
  });
}

export function updateTaskOwnerApi(taskId, assignedOwner, token) {
  return request(`/api/tasks/${encodeURIComponent(taskId)}/owner`, {
    method: 'PATCH',
    body: { assignedOwner },
    token,
  });
}

export function updateTaskReviewApi(taskId, reviewStatus, token) {
  return request(`/api/tasks/${encodeURIComponent(taskId)}/review`, {
    method: 'PATCH',
    body: { reviewStatus },
    token,
  });
}

export function fetchActivityLogsApi(token, { taskId = '', limit = 100 } = {}) {
  const params = new URLSearchParams();
  if (taskId) params.set('taskId', taskId);
  if (limit) params.set('limit', String(limit));
  const query = params.toString();

  return request(`/api/activity${query ? `?${query}` : ''}`, {
    method: 'GET',
    token,
  });
}
