const mongoose = require('mongoose');
const { Schema } = mongoose;

// Small server-wide settings the app creates for itself, such as the phone-alert
// key pair when none is set in the environment. Never returned by the API as is.
const appSettingSchema = new Schema({
  key: { type: String, required: true, unique: true, trim: true, maxlength: 60 },
  value: { type: Schema.Types.Mixed, required: true },
}, { timestamps: true, strict: 'throw' });

module.exports = mongoose.model('AppSetting', appSettingSchema);
