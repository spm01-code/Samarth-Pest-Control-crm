import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import PizZip from "pizzip";
import { PDFDocument } from "pdf-lib";

import Quotation from "../model/quotationModel.js";
import Service from "../model/serviceModel.js";
import Customer from "../model/customerModel.js";
import Employee from "../model/employeeModel.js";
import CompanySetting from "../model/companySettingModel.js";
import DocumentSequence from "../model/documentSequenceModel.js";
import {
  createQuotation,
  updateQuotation,
} from "../controller/quotationController.js";
import {
  createService,
  updateService,
} from "../controller/serviceController.js";
import {
  generateQuotationDocx,
  generateOneTimeJobDocx,
} from "../utils/docGenerator.js";
import { generatePdfFromPdfTemplate } from "../utils/pdfTemplateGenerator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, "..");
process.chdir(serverRoot);

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

const extractDocxText = (buffer) => {
  const zip = new PizZip(buffer);
  const xml = zip.file("word/document.xml")?.asText() || "";
  return xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
};

const mockCustomer = {
  _id: "65a000000000000000000010",
  fullName: "Acme Pest Client",
  companyName: "Acme Pvt Ltd",
  jobNo: "A/01",
  address: "Andheri East, Mumbai",
  phone: "9876543210",
  email: "client@acme.test",
  gstNumber: "27AAAAA0000A1Z5",
  contactPerson: "Mr. Mehta",
};

const origCustomerFindById = Customer.findById;
const origEmployeeFindById = Employee.findById;
const origCompanySettingFindOne = CompanySetting.findOne;
const origQuotationCreate = Quotation.create;
const origQuotationFindById = Quotation.findById;
const origQuotationFindByIdAndUpdate = Quotation.findByIdAndUpdate;
const origServiceSave = Service.prototype.save;
const origServicePopulate = Service.prototype.populate;
const origServiceFindById = Service.findById;
const origServiceFindByIdAndUpdate = Service.findByIdAndUpdate;
const origDocSeqFindOneAndUpdate = DocumentSequence.findOneAndUpdate;
const origDocSeqFindOne = DocumentSequence.findOne;

const quotationStore = new Map();
const serviceStore = new Map();
let seqCounter = 100;

const wrapPopulate = (doc) => ({
  populate() {
    return this;
  },
  lean: async () => doc,
  then(resolve, reject) {
    return Promise.resolve(doc).then(resolve, reject);
  },
});

try {
  // Mock persistence layers (in-memory only; zero production DB impact)
  Customer.findById = (id) => {
    const found = String(id) === mockCustomer._id ? mockCustomer : null;
    return {
      session() {
        return this;
      },
      lean: async () => found,
      then(resolve, reject) {
        return Promise.resolve(found).then(resolve, reject);
      },
    };
  };

  Employee.findById = () => ({
    session() {
      return this;
    },
    then(resolve, reject) {
      return Promise.resolve(null).then(resolve, reject);
    },
  });

  CompanySetting.findOne = () => ({
    select() {
      return this;
    },
    session() {
      return this;
    },
    lean: async () => ({ numberingFinancialYear: "26-27", numberingYear: "2026" }),
    then(resolve, reject) {
      return Promise.resolve({
        numberingFinancialYear: "26-27",
        numberingYear: "2026",
      }).then(resolve, reject);
    },
  });

  DocumentSequence.findOne = () => ({
    session() {
      return this;
    },
    lean: async () => null,
    then(resolve, reject) {
      return Promise.resolve(null).then(resolve, reject);
    },
  });

  DocumentSequence.findOneAndUpdate = async (filter) => {
    seqCounter += 1;
    const prefix =
      filter?.documentType === "ONE_TIME_JOB" ? "Job No/" : "SPM/QTN/";
    return {
      documentType: filter?.documentType,
      financialYear: filter?.financialYear || "26-27",
      currentValue: seqCounter,
      prefix,
    };
  };

  Quotation.create = async (docData) => {
    // Validate against real Mongoose schema!
    const instance = new Quotation(docData);
    await instance.validate();
    const plain = instance.toObject();
    plain._id = String(instance._id);
    quotationStore.set(plain._id, plain);
    return plain;
  };

  Quotation.findById = (id) => {
    const found = quotationStore.get(String(id)) || null;
    return wrapPopulate(found);
  };

  Quotation.findByIdAndUpdate = async (id, updateData) => {
    const existing = quotationStore.get(String(id));
    if (!existing) return null;
    const merged = { ...existing, ...updateData };
    const instance = new Quotation(merged);
    await instance.validate();
    const saved = instance.toObject();
    saved._id = String(id);
    quotationStore.set(saved._id, saved);
    return saved;
  };

  Service.prototype.save = async function () {
    await this.validate();
    const plain = this.toObject();
    plain._id = String(this._id);
    serviceStore.set(plain._id, plain);
    return this;
  };

  Service.prototype.populate = async function () {
    return this;
  };

  Service.findById = (id) => {
    const found = serviceStore.get(String(id)) || null;
    return wrapPopulate(found);
  };

  Service.findByIdAndUpdate = (id, updateData) => {
    const existing = serviceStore.get(String(id));
    if (!existing) return wrapPopulate(null);
    const { $unset, ...setFields } = updateData || {};
    const merged = { ...existing, ...setFields };
    if ($unset) {
      for (const k of Object.keys($unset)) {
        delete merged[k];
      }
    }
    const instance = new Service(merged);
    const saved = instance.toObject();
    saved._id = String(id);
    serviceStore.set(saved._id, saved);
    return wrapPopulate(saved);
  };

  console.log("====================================================================");
  console.log("  PART 1: QUOTATION OPTIONAL SERVICE COSTS & MANDATORY TOTAL AMOUNT ");
  console.log("====================================================================");

  let unpricedQuotationId = null;
  let mixedQuotationId = null;

  await test("1. Create PC quotation with multiple unpriced services and mandatory totalAmount succeeds", async () => {
    const res = makeRes();
    await createQuotation(
      {
        body: {
          quotationType: "PC",
          customer: mockCustomer._id,
          premises: "Acme Head Office",
          totalAmount: 18500.5,
          services: [
            { serviceName: "General Pest Control", frequency: "Monthly", cost: null },
            { serviceName: "Rodent Control", frequency: "Fortnightly", cost: "" },
            { serviceName: "Cockroach Gel Treatment", frequency: "Quarterly" },
          ],
        },
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.quotation.totalAmount, 18500.5);
    assert.equal(res.body.quotation.services.length, 3);
    for (const s of res.body.quotation.services) {
      assert.equal(s.cost, null);
    }
    unpricedQuotationId = res.body.quotation._id;
  });

  await test("2. Creating PC quotation without totalAmount is rejected (400)", async () => {
    for (const badTotal of [undefined, null, "", "   ", 0, "0", -500, "abc", "100.123"]) {
      const res = makeRes();
      await createQuotation(
        {
          body: {
            quotationType: "PC",
            customer: mockCustomer._id,
            premises: "Acme Head Office",
            totalAmount: badTotal,
            services: [
              { serviceName: "General Pest Control", frequency: "Monthly", cost: 2000 },
            ],
          },
        },
        res,
      );
      assert.equal(
        res.statusCode,
        400,
        `Expected 400 for totalAmount=${JSON.stringify(badTotal)}, got ${res.statusCode}`,
      );
      assert.equal(res.body.success, false);
      assert.match(res.body.message, /Total Quotation Amount/i);
    }
  });

  await test("3. Create PC quotation with mixed priced/unpriced services keeps manual total authoritative", async () => {
    const res = makeRes();
    await createQuotation(
      {
        body: {
          quotationType: "PC",
          customer: mockCustomer._id,
          premises: "Acme Warehouse",
          totalAmount: 25000,
          services: [
            { serviceName: "Fumigation", frequency: "One Time Job", cost: 5000 },
            { serviceName: "Fogging", frequency: "Monthly", cost: "" },
          ],
        },
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.quotation.totalAmount, 25000);
    assert.equal(res.body.quotation.services[0].cost, 5000);
    assert.equal(res.body.quotation.services[1].cost, null);
    mixedQuotationId = res.body.quotation._id;
  });

  await test("4. Edit PC quotation totalAmount and reject invalid totalAmount without overwriting", async () => {
    const badRes = makeRes();
    await updateQuotation(
      {
        params: { id: mixedQuotationId },
        body: { totalAmount: 0 },
      },
      badRes,
    );
    assert.equal(badRes.statusCode, 400);
    assert.equal(quotationStore.get(mixedQuotationId).totalAmount, 25000);

    const goodRes = makeRes();
    await updateQuotation(
      {
        params: { id: mixedQuotationId },
        body: {
          totalAmount: 31250.75,
          services: [
            { serviceName: "Fumigation", frequency: "One Time Job", cost: "" },
            { serviceName: "Fogging", frequency: "Monthly", cost: 4000 },
          ],
        },
      },
      goodRes,
    );
    assert.equal(goodRes.statusCode, 200);
    assert.equal(goodRes.body.quotation.totalAmount, 31250.75);
    assert.equal(goodRes.body.quotation.services[0].cost, null);
    assert.equal(goodRes.body.quotation.services[1].cost, 4000);
  });

  await test("5. Partial update without totalAmount preserves existing saved totalAmount", async () => {
    const res = makeRes();
    await updateQuotation(
      {
        params: { id: unpricedQuotationId },
        body: { status: "Sent" },
      },
      res,
    );
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.quotation.status, "Sent");
    assert.equal(res.body.quotation.totalAmount, 18500.5);
  });

  await test("6. Legacy ATT quotation creation still works without totalAmount", async () => {
    const res = makeRes();
    await createQuotation(
      {
        body: {
          quotationType: "ATT",
          customer: mockCustomer._id,
          premises: "Proposed Building",
          treatments: [
            {
              typeOfTreatment: "Anti Termite Pre-construction Treatment",
              warrantyPeriod: "10 Years",
              chemicalUsed: "Imidacloprid 30.5 % SC",
              serviceCharges: "Rs. 65/-- Per Sq. Mtr.",
            },
          ],
        },
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.quotation.quotationType, "ATT");
  });

  await test("7. Quotation DOCX/PDF generation displays manual totalAmount and leaves unpriced service costs blank", async () => {
    const unpricedQtn = {
      ...quotationStore.get(unpricedQuotationId),
      customer: mockCustomer,
    };
    const docRes = await generateQuotationDocx(unpricedQtn);
    assert.equal(docRes.data.totalAmount, "18,500.50");
    assert.equal(docRes.data.services[0].amount, "");
    assert.equal(docRes.data.services[1].amount, "");
    assert.equal(docRes.data.services[2].amount, "");

    const mixedQtn = {
      ...quotationStore.get(mixedQuotationId),
      customer: mockCustomer,
    };
    const mixedDocRes = await generateQuotationDocx(mixedQtn);
    assert.equal(mixedDocRes.data.totalAmount, "31,250.75");
    assert.equal(mixedDocRes.data.services[0].amount, "");
    assert.equal(mixedDocRes.data.services[1].amount, "4,000.00");

    // Verify DOCX template rendering explicitly
    const docxTplPath = path.resolve(
      serverRoot,
      "uploads/templates/1788632701406-897400651.docx",
    );
    if (fs.existsSync(docxTplPath)) {
      const PizZipMod = PizZip;
      const Docxtemplater = (await import("docxtemplater")).default;
      const zip = new PizZipMod(fs.readFileSync(docxTplPath, "binary"));
      const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });
      doc.render(mixedDocRes.data);
      const buf = doc.getZip().generate({ type: "nodebuffer" });
      const text = extractDocxText(buf);
      assert.ok(text.includes("31,250.75"), "DOCX should contain authoritative total 31,250.75");
      assert.ok(text.includes("4,000.00"), "DOCX should contain priced service 4,000.00");
      assert.ok(
        !/(?<![0-9,])0\.00\b/.test(text),
        "DOCX should NOT display artificial standalone 0.00 for unpriced service",
      );
    }

    // Verify PDF template rendering explicitly
    const pdfTplPath = path.resolve(
      serverRoot,
      "uploads/templates/1791628450521-535595073.pdf",
    );
    if (fs.existsSync(pdfTplPath)) {
      const pdfBuf = await generatePdfFromPdfTemplate(
        pdfTplPath,
        mixedDocRes.data,
        "quotation",
      );
      const pdfDoc = await PDFDocument.load(pdfBuf);
      assert.ok(pdfDoc.getPageCount() >= 1);
    }
  });

  await test("8. Invalid optional individual service cost is rejected (400)", async () => {
    const res = makeRes();
    await createQuotation(
      {
        body: {
          quotationType: "PC",
          customer: mockCustomer._id,
          premises: "Acme Annex",
          totalAmount: 10000,
          services: [
            { serviceName: "Spray", frequency: "Monthly", cost: -50 },
          ],
        },
      },
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /Service #1 cost/i);
  });

  console.log("");
  console.log("====================================================================");
  console.log("  PART 2: ONE TIME JOB FREQUENCY LOCK & CUSTOM FREQUENCY LABEL      ");
  console.log("====================================================================");

  let otjDefaultId = null;
  let otjCustomId = null;
  let regularServiceId = null;

  await test("9. Create One Time Job with empty customFrequencyLabel keeps system frequency one-time", async () => {
    const res = makeRes();
    await createService(
      {
        body: {
          customerName: "Walk-in Customer",
          serviceName: "Bed Bug Treatment",
          frequency: "One Time Job",
          customFrequencyLabel: "",
          serviceDate: "2026-12-21",
          address: "Borivali West",
          amount: 3500,
        },
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.service.frequency, "one-time");
    assert.equal(res.body.service.customFrequencyLabel, "");
    otjDefaultId = String(res.body.service._id);
  });

  await test("10. Create One Time Job with customFrequencyLabel persists separately from system frequency", async () => {
    const res = makeRes();
    await createService(
      {
        body: {
          customerName: "Premium Client",
          serviceName: "Special Fumigation",
          frequency: "one-time",
          customFrequencyLabel: "Special treatment – 2 visits",
          serviceDate: "2026-12-21",
          address: "BKC, Mumbai",
          amount: 12000,
        },
      },
      res,
    );
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.service.frequency, "one-time");
    assert.equal(res.body.service.customFrequencyLabel, "Special treatment – 2 visits");
    otjCustomId = String(res.body.service._id);
  });

  await test("11. Edit One Time Job updates customFrequencyLabel and rejects system frequency change", async () => {
    const blockedRes = makeRes();
    await updateService(
      {
        params: { id: otjCustomId },
        body: {
          frequency: "monthly",
          customerName: "Premium Client",
        },
      },
      blockedRes,
    );
    assert.equal(blockedRes.statusCode, 400);
    assert.match(blockedRes.body.message, /cannot be changed for a One Time Job/i);
    assert.equal(serviceStore.get(otjCustomId).frequency, "one-time");

    const okRes = makeRes();
    await updateService(
      {
        params: { id: otjCustomId },
        body: {
          customFrequencyLabel: "As per requirement",
          area: "Office Floor 3",
        },
      },
      okRes,
    );
    assert.equal(okRes.statusCode, 200);
    assert.equal(okRes.body.service.frequency, "one-time");
    assert.equal(okRes.body.service.customFrequencyLabel, "As per requirement");
    assert.equal(okRes.body.service.area, "Office Floor 3");
  });

  await test("12. Over-length customFrequencyLabel is rejected (400)", async () => {
    const res = makeRes();
    await updateService(
      {
        params: { id: otjCustomId },
        body: {
          customFrequencyLabel: "x".repeat(120),
        },
      },
      res,
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /100 characters/i);
  });

  await test("13. One Time Job DOCX/PDF renders customFrequencyLabel or falls back to 'One Time Job'", async () => {
    const defaultSrv = serviceStore.get(otjDefaultId);
    const defaultDoc = await generateOneTimeJobDocx(defaultSrv);
    assert.equal(defaultDoc.data.frequency, "One Time Job");
    const defaultText = extractDocxText(defaultDoc.buffer);
    assert.ok(defaultText.includes("One Time Job"), "Default OTJ DOCX must show 'One Time Job'");

    const customSrv = serviceStore.get(otjCustomId);
    const customDoc = await generateOneTimeJobDocx(customSrv);
    assert.equal(customDoc.data.frequency, "As per requirement");
    assert.equal(customDoc.data.systemFrequency, "One Time Job");
    const customText = extractDocxText(customDoc.buffer);
    assert.ok(
      customText.includes("As per requirement"),
      "Custom OTJ DOCX must display customFrequencyLabel",
    );

    // Verify PDF template renders custom frequency cleanly (including en-dash)
    const pdfTplPath = path.resolve(
      serverRoot,
      "uploads/templates/FORMAT - ONE TIME JOB.pdf",
    );
    if (fs.existsSync(pdfTplPath)) {
      const pdfBuf = await generatePdfFromPdfTemplate(
        pdfTplPath,
        {
          ...customDoc.data,
          customFrequencyLabel: "Special treatment – 2 visits",
        },
        "one-time-job",
      );
      const pdfDoc = await PDFDocument.load(pdfBuf);
      assert.ok(pdfDoc.getPageCount() >= 1);
    }
  });

  await test("14. Regular service create/update remains unaffected and strips customFrequencyLabel", async () => {
    const createRes = makeRes();
    await createService(
      {
        body: {
          customer: mockCustomer._id,
          serviceName: "Monthly Pest Control",
          frequency: "monthly",
          customFrequencyLabel: "Should be ignored",
          serviceDate: "2026-12-21",
          address: "Andheri East",
          amount: 5000,
        },
      },
      createRes,
    );
    assert.equal(createRes.statusCode, 201);
    assert.equal(createRes.body.service.frequency, "monthly");
    assert.equal(createRes.body.service.customFrequencyLabel, "");
    regularServiceId = String(createRes.body.service._id);

    const updateRes = makeRes();
    await updateService(
      {
        params: { id: regularServiceId },
        body: {
          frequency: "Quarterly",
          customFrequencyLabel: "Still ignored",
        },
      },
      updateRes,
    );
    assert.equal(updateRes.statusCode, 200);
    assert.equal(updateRes.body.service.frequency, "Quarterly");
    assert.equal(updateRes.body.service.customFrequencyLabel, "");
  });

  console.log(`\nALL ${passed} TESTS PASSED!`);
} finally {
  Customer.findById = origCustomerFindById;
  Employee.findById = origEmployeeFindById;
  CompanySetting.findOne = origCompanySettingFindOne;
  Quotation.create = origQuotationCreate;
  Quotation.findById = origQuotationFindById;
  Quotation.findByIdAndUpdate = origQuotationFindByIdAndUpdate;
  Service.prototype.save = origServiceSave;
  Service.prototype.populate = origServicePopulate;
  Service.findById = origServiceFindById;
  Service.findByIdAndUpdate = origServiceFindByIdAndUpdate;
  DocumentSequence.findOneAndUpdate = origDocSeqFindOneAndUpdate;
  DocumentSequence.findOne = origDocSeqFindOne;
}
