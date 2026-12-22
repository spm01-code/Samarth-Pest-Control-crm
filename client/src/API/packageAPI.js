import { BASE_URL } from "./apiConfig";

const API_URL = `${BASE_URL}/packages`;

const getHeaders = (token) => {
  if (!token) {
    throw new Error("Please login to access packages");
  }
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
  };
};

const parseResponse = async (response, fallbackMessage) => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.message || fallbackMessage);
    err.status = response.status;
    err.data = data;
    throw err;
  }
  return data;
};

export const fetchPackagesAPI = async (params = {}, token) => {
  const qs = new URLSearchParams();
  if (params.search) qs.set("search", params.search);
  if (params.status) qs.set("status", params.status);
  if (params.customerId) qs.set("customerId", params.customerId);
  if (params.includeArchived !== undefined) {
    qs.set("includeArchived", String(params.includeArchived));
  }
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  qs.set("sortOrder", params.sortOrder === "oldest" ? "oldest" : "newest");

  const queryStr = qs.toString();
  const response = await fetch(`${API_URL}${queryStr ? `?${queryStr}` : ""}`, {
    method: "GET",
    headers: getHeaders(token),
  });
  return parseResponse(response, "Failed to fetch packages");
};

export const fetchPackageByIdAPI = async (id, token) => {
  const response = await fetch(`${API_URL}/${id}`, {
    method: "GET",
    headers: getHeaders(token),
  });
  return parseResponse(response, "Failed to fetch package details");
};

export const createPackageAPI = async (packageData, token) => {
  const response = await fetch(`${API_URL}/create`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify(packageData),
  });
  return parseResponse(response, "Failed to create package");
};

export const updatePackageAPI = async (id, packageData, token) => {
  const response = await fetch(`${API_URL}/${id}`, {
    method: "PUT",
    headers: getHeaders(token),
    body: JSON.stringify(packageData),
  });
  return parseResponse(response, "Failed to update package");
};

export const addServicesToPackageAPI = async (id, services, token) => {
  const response = await fetch(`${API_URL}/${id}/services`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify({ services }),
  });
  return parseResponse(response, "Failed to add services to package");
};

export const removeServiceFromPackageAPI = async (id, serviceId, token) => {
  const response = await fetch(`${API_URL}/${id}/services/${serviceId}`, {
    method: "DELETE",
    headers: getHeaders(token),
  });
  return parseResponse(response, "Failed to remove service from package");
};

export const deletePackageAPI = async (id, token) => {
  const response = await fetch(`${API_URL}/${id}`, {
    method: "DELETE",
    headers: getHeaders(token),
  });
  return parseResponse(response, "Failed to delete package");
};

export const generatePackageInvoiceAPI = async (id, invoiceData, token) => {
  const response = await fetch(`${API_URL}/${id}/invoice`, {
    method: "POST",
    headers: getHeaders(token),
    body: JSON.stringify(invoiceData),
  });
  return parseResponse(response, "Failed to generate package invoice");
};
