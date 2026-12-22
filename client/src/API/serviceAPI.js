import { BASE_URL } from "./apiConfig";

const API_URL = `${BASE_URL}/services`;

const getHeaders = (token) => {
  if (!token) {
    throw new Error("Please login to view services");
  }

  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
};

// Get All Services
export const fetchServicesAPI = async (token, sortOrder = "newest") => {
  const normalizedOrder = sortOrder === "oldest" ? "oldest" : "newest";
  const response = await fetch(`${API_URL}?sortOrder=${encodeURIComponent(normalizedOrder)}`, {
    method: "GET",
    headers: getHeaders(token),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch services");
  }

  return data;
};

// Get Single Service
export const fetchServiceAPI = async (id, token) => {
  const response = await fetch(`${API_URL}/${id}`, {
    method: "GET",
    headers: getHeaders(token),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to fetch service");
  }

  return data;
};

// Create Service
export const createServiceAPI = async (serviceData, token) => {
  const response = await fetch(`${API_URL}/create`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify(serviceData),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to create service");
  }

  return data;
};

// Update Service
export const updateServiceAPI = async (id, serviceData, token) => {
  const response = await fetch(`${API_URL}/${id}`, {
    method: "PUT",
    headers: getHeaders(token),
    body: JSON.stringify(serviceData),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to update service");
  }

  return data;
};

// Delete Service
export const deleteServiceAPI = async (id, token) => {
  const response = await fetch(`${API_URL}/${id}`, {
    method: "DELETE",
    headers: getHeaders(token),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to delete service");
  }

  return data;
};

// Download URLs for Service Paper
export const getServiceDocxUrl = (id, token) => {
  return `${API_URL}/${id}/docx?token=${encodeURIComponent(token || "")}`;
};

export const getServicePdfUrl = (id, token) => {
  return `${API_URL}/${id}/pdf?token=${encodeURIComponent(token || "")}`;
};

// Record Payment for Service
export const recordServicePaymentAPI = async (id, paymentData, token) => {
  const response = await fetch(`${API_URL}/${id}/payment`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify(paymentData),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to record payment");
  }

  return data;
};

// Update Payment Entry for Service
export const updateServicePaymentAPI = async (id, paymentId, paymentData, token) => {
  const response = await fetch(`${API_URL}/${id}/payment/${paymentId}`, {
    method: "PUT",
    headers: getHeaders(token),
    body: JSON.stringify(paymentData),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to update payment");
  }

  return data;
};

// Delete Payment Entry for Service
export const deleteServicePaymentAPI = async (id, paymentId, token) => {
  const response = await fetch(`${API_URL}/${id}/payment/${paymentId}`, {
    method: "DELETE",
    headers: getHeaders(token),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to delete payment");
  }

  return data;
};

// Update Individual Upcoming Service Date (Recalculates subsequent dates)
export const updateServiceUpcomingDateAPI = async (id, scheduleData, token) => {
  const response = await fetch(`${API_URL}/${id}/upcoming-date`, {
    method: "PATCH",
    headers: getHeaders(token),
    body: JSON.stringify(scheduleData),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to update service schedule");
  }

  return data;
};

// Bulk Delete Services (including One Time Jobs)
export const bulkDeleteServicesAPI = async (ids, token) => {
  const response = await fetch(`${API_URL}/bulk-delete`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify({ ids }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to bulk delete services");
  }

  return data;
};
