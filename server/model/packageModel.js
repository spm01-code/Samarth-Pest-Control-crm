import mongoose from "mongoose";

const packageSchema = new mongoose.Schema(
  {
    packageReference: {
      type: String,
      trim: true,
      required: true,
      unique: true,
    },

    packageName: {
      type: String,
      required: true,
      trim: true,
    },

    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Customer",
      required: true,
      index: true,
    },

    customerName: {
      type: String,
      trim: true,
      default: "",
    },

    customerPhone: {
      type: String,
      trim: true,
      default: "",
    },

    customerSnapshot: {
      name: { type: String, trim: true, default: "" },
      phoneNo: { type: String, trim: true, default: "" },
      email: { type: String, trim: true, default: "" },
      address: { type: String, trim: true, default: "" },
      gstNumber: { type: String, trim: true, default: "" },
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },

    startDate: {
      type: Date,
      required: true,
    },

    endDate: {
      type: Date,
      default: null,
    },

    status: {
      type: String,
      enum: ["Draft", "Active", "Completed", "Cancelled", "Archived"],
      default: "Active",
      index: true,
    },

    services: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Service",
      },
    ],

    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },

    archivedAt: {
      type: Date,
      default: null,
    },

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      required: false,
    },
  },
  {
    timestamps: true,
  }
);

packageSchema.index({ customer: 1, createdAt: -1 });
packageSchema.index({ isArchived: 1, status: 1, createdAt: -1 });

export default mongoose.model("Package", packageSchema);
