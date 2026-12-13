const authActions = require('./auth');
const attendanceActions = require('./attendance');
const dashActions = require('./dashboard');
const rActions = require('./reports');
const persActions = require('./personnel');
const paActions = require('./personnel-admin');
const prActions = require('./projects');
const pettyActions = require('./pettycash');
const pettyExport = require('./pettyexport');
const payActions = require('./payroll');
const reActions = require('./reports-extended');
const chActions = require('./chiller');
const stActions = require('./settings');
const peActions = require('./personnel-extras');

const supActions = require('./supervisor');
const workerPlanActions = require('./worker-plan');
const aiActions = require('./ai');
const planTodayActions = require('./plan-today');
const aiRoomActions = require('./ai-room');
const actions = {
  // auth
  login: authActions.login,
  verifyPin: authActions.verifyPin,
  // attendance
  myStatus: attendanceActions.myStatus,
  getReportsRange: require('./reports-range').getReportsRange,
  supWorkerLookup: require('./sup-workers').supWorkerLookup,
  supWorkerClockIn: require('./sup-workers').supWorkerClockIn,
  supWorkerClockOut: require('./sup-workers').supWorkerClockOut,
  supTodayTeam: require('./sup-workers').supTodayTeam,
  supTeamStatus: require('./sup-workers').supTeamStatus,
  supWorkerCandidates: require('./sup-workers').supWorkerCandidates,
  planList: workerPlanActions.planList,
  planSave: workerPlanActions.planSave,
  planDelete: workerPlanActions.planDelete,
  supTodayPlan: workerPlanActions.supTodayPlan,
  attPeople: require('./att-report').attPeople,
  attMonthReport: require('./att-report').attMonthReport,
  dayTimesSelf: require('./personnel').dayTimesSelf,
  ...require('./material'),
  clockIn: attendanceActions.clockIn,
  clockOut: attendanceActions.clockOut,
  getOpenShifts: attendanceActions.getOpenShifts,
  closeOpenShift: attendanceActions.closeOpenShift,
  getOnCallStatus: attendanceActions.getOnCallStatus,
  onCallClockIn: attendanceActions.onCallClockIn,
  onCallClockOut: attendanceActions.onCallClockOut,
  // dashboard
  dashboard: dashActions.dashboard,
  getChangedClockOuts: dashActions.getChangedClockOuts,
  getPendingLeaves: dashActions.getPendingLeaves,
  updateClockOutRequest: rActions.updateClockOutRequest,
  // reports admin
  approve: rActions.approve,
  deleteReport: rActions.deleteReport,
  approveAtt: rActions.approveAtt,
  approveLeave: rActions.approveLeave,
  approveChangedClockOut: rActions.approveChangedClockOut,
  updateAttendanceTime: rActions.updateAttendanceTime,
  // personnel (self)
  submitReport: persActions.submitReport,
  myReports: persActions.myReports,
  reportDetail: persActions.reportDetail,
  updateReport: persActions.updateReport,
  dayReportsSelf: persActions.dayReportsSelf,
  getMyLeaves: persActions.getMyLeaves,
  submitLeave: persActions.submitLeave,
  getLeaveBalanceInfo: persActions.getLeaveBalanceInfo,
  // personnel (admin)
  addPersonnel: paActions.addPersonnel,
  setStatus: paActions.setStatus,
  deletePersonnel: paActions.deletePersonnel,
  updateRole: paActions.updateRole,
  getUserProjects: paActions.getUserProjects,
  setUserProjects: paActions.setUserProjects,
  setPin: paActions.setPin,
  regenToken: paActions.regenToken,
  getOrCreateLink: paActions.getOrCreateLink,
  savePhoto: paActions.savePhoto,
  // projects
  listProjects: prActions.listProjects,
  addProject: prActions.addProject,
  updateProject: prActions.updateProject,
  // reports extended
  dayReports: reActions.dayReports,
  monthlyReports: reActions.monthlyReports,
  chillerOperatorMonth: reActions.chillerOperatorMonth,
  submitMissed: reActions.submitMissed,
  missedAllowed: reActions.missedAllowed,
  // chiller
  getChillers: chActions.getChillers,
  submitChillerLog: chActions.submitChillerLog,
  submitMissedChillerLog: chActions.submitMissedChillerLog,
  getFilledHours: chActions.getFilledHours,
  getChillerLogsForOperator: chActions.getChillerLogsForOperator,
  getMyChillerPastLogs: chActions.getMyChillerPastLogs,
  getChillerLogs: chActions.getChillerLogs,
  getChillerLogsForExcel: chActions.getChillerLogsForExcel,
  // settings + devices + ping
  getSettings: stActions.getSettings,
  saveSettings: stActions.saveSettings,
  setPersonnelDeviceCode: stActions.setPersonnelDeviceCode,
  getDevicePersonnelMap: stActions.getDevicePersonnelMap,
  ping: stActions.ping,
  // personnel extras
  setPersonnelSupervisor: peActions.setPersonnelSupervisor,
  updatePersonnelStartDate: peActions.updatePersonnelStartDate,
  setPersonnelNoGps: peActions.setPersonnelNoGps,
  setPersonnelMissed: peActions.setPersonnelMissed,
  setPersonnelChillers: peActions.setPersonnelChillers,
  setPersonnelPerm: peActions.setPersonnelPerm,
  setPersonnelInfo: peActions.setPersonnelInfo,
  pettyParseSms: pettyActions.pettyParseSms,
  pettyAdd: pettyActions.pettyAdd,
  pettyDelete: pettyActions.pettyDelete,
  pettyList: pettyActions.pettyList,
  pettyReceipt: pettyActions.pettyReceipt,
  pettySupervisors: pettyActions.pettySupervisors,
  pettyWho: pettyActions.pettyWho,
  pettyProjects: pettyActions.pettyProjects,
  pettyEdit: pettyActions.pettyEdit,
  pettyExportSave: pettyExport.pettyExportSave,
  importDeviceAttendance: peActions.importDeviceAttendance,
  getAttendanceForPerson: peActions.getAttendanceForPerson,
  getMonthlyAttTimes: peActions.getMonthlyAttTimes,
  // payroll
  getPayrollSettings: payActions.getPayrollSettings,
  savePayrollSettings: payActions.savePayrollSettings,
  getPersonPayrollSettings: payActions.getPersonPayrollSettings,
  updatePersonPayrollSettings: payActions.updatePersonPayrollSettings,
  clearPersonPayrollOverrides: payActions.clearPersonPayrollOverrides,
  calculatePayroll: payActions.calculatePayroll,
  savePayrollToSheet: payActions.savePayrollToSheet,
  getSalarySlips: payActions.getSalarySlips,
  deleteSalarySlip: payActions.deleteSalarySlip,
  getAbsencesForMonth: payActions.getAbsencesForMonth,
  convertAbsencesToLeave: payActions.convertAbsencesToLeave,
  convertLeaveToAbsence: payActions.convertLeaveToAbsence,
  savePayrollAttendance: payActions.savePayrollAttendance,
  getSupervisorTeam: supActions.getSupervisorTeam,
  getSupervisorTeamReports: supActions.getSupervisorTeamReports,
  getSupervisorHome: supActions.getSupervisorHome,
  getSupervisorTeamLeaves: supActions.getSupervisorTeamLeaves,
  supervisorDecision: supActions.supervisorDecision,
  supervisorLeaveDecision: supActions.supervisorLeaveDecision,
  supervisorManualAttendance: attendanceActions.supervisorManualAttendance,
  listPendingManualAttendance: attendanceActions.listPendingManualAttendance,
  reviewManualAttendance: attendanceActions.reviewManualAttendance,
  approveManualAttendance: attendanceActions.approveManualAttendance,
  // AI
  aiSettingsGet: aiActions.aiSettingsGet,
  aiSettingsSave: aiActions.aiSettingsSave,
  aiTestConnection: aiActions.aiTestConnection,
  aiDashboardDynamic: aiActions.aiDashboardDynamic,
  aiChatMessage: aiActions.aiChatMessage,
  aiChatHistory: aiActions.aiChatHistory,
  aiArchiveList: aiActions.aiArchiveList,
  aiArchiveGet: aiActions.aiArchiveGet,
  aiKnowledgeList: aiActions.aiKnowledgeList,
  aiKnowledgeSave: aiActions.aiKnowledgeSave,
  aiKnowledgeDelete: aiActions.aiKnowledgeDelete,
  planToday: planTodayActions.planToday,
  planEnter: planTodayActions.planEnter,
  aiRoomGet: aiRoomActions.aiRoomGet,
  aiRoomRun: aiRoomActions.aiRoomRun,
  aiRoomSetTime: aiRoomActions.aiRoomSetTime,
  aiProposalDecide: aiRoomActions.aiProposalDecide,
};

async function dispatch(p) {
  const action = p.action;
  if (!action) throw new Error('action الزامی است');
  const fn = actions[action];
  if (!fn) throw new Error('عملیات نامعتبر: ' + action);
  return await fn(p);
}

module.exports = { dispatch };
