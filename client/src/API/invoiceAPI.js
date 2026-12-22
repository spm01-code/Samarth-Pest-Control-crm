import { BASE_URL } from "./apiConfig";
const API_URL = `${BASE_URL}/invoices`;

export const createInvoiceAPI = async (
  invoiceData,
  token
) => {
  const response = await fetch(`${API_URL}/create`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(invoiceData),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to create invoice"
    );
  }

  return data;
};

export const fetchInvoicesAPI = async (
  token,
  sortOrder = "newest"
) => {
  const normalizedOrder = sortOrder === "oldest" ? "oldest" : "newest";
  const response = await fetch(`${API_URL}?sortOrder=${encodeURIComponent(normalizedOrder)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to fetch invoices"
    );
  }

  return data;
};

export const fetchInvoiceByIdAPI = async (
  id,
  token
) => {
  const response = await fetch(
    `${API_URL}/${id}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to fetch invoice"
    );
  }

  return data;
};

export const updateInvoiceAPI = async (
  id,
  invoiceData,
  token
) => {
  const response = await fetch(
    `${API_URL}/${id}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(invoiceData),
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to update invoice"
    );
  }

  return data;
};

export const deleteInvoiceAPI = async (
  id,
  token
) => {
  const response = await fetch(
    `${API_URL}/${id}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to delete invoice"
    );
  }

  return data;
};

export const fetchInvoiceByServiceIdAPI = async (
  serviceId,
  token
) => {
  const response = await fetch(
    `${API_URL}/service/${serviceId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to check invoice for service"
    );
  }

  return data;
};

export const bulkDeleteInvoicesAPI = async (ids, token) => {
  const response = await fetch(`${API_URL}/bulk-delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ids }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Failed to delete invoices");
  }

  return data;
};

export const generateNextInvoiceAPI = async (
  sourceInvoiceId,
  payload,
  token
) => {
  const response = await fetch(`${API_URL}/${sourceInvoiceId}/generate-next`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(payload?.clientRequestId
        ? { "Idempotency-Key": payload.clientRequestId }
        : {}),
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data.message || "Failed to generate next invoice"
    );
  }

  return data;
};
