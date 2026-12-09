// ClimbUp Mentor Studio - Hierarchical LMS Controller (Courses -> Videos & Resources -> Users & Live Classes)

// ==========================================
// TOP-LEVEL SHARED STATE
// ==========================================
let currentCourseId = "";
let coursesCache = [];
let allLessonsCache = [];
let courseResourcesCache = [];

// Attach to window for robust inter-module access
window.currentCourseId = currentCourseId;
window.coursesCache = coursesCache;
window.allLessonsCache = allLessonsCache;
window.courseResourcesCache = courseResourcesCache;
window.__adminAccessToken = "";

// Upload modal state
let modalVideoMode = "file";
let modalSelectedVideoFile = null;

document.addEventListener("DOMContentLoaded", () => {
  // Auto-detect Backend API Host
  const isLocalDevPort = (window.location.port === "5500" || window.location.port === "3000" || window.location.protocol === "file:");
  const API_BASE = isLocalDevPort ? "http://127.0.0.1:8000" : "";

  const originalFetch = window.fetch;
  window.fetch = function(url, options = {}) {
    if (typeof url === "string" && url.startsWith("/api/")) {
      url = API_BASE + url;
      if (window.__adminAccessToken) {
        const hdrs = new Headers(options.headers || {});
        if (!hdrs.has("Authorization")) {
          hdrs.set("Authorization", `Bearer ${window.__adminAccessToken}`);
        }
        options = { ...options, headers: hdrs };
      }
    }
    return originalFetch(url, options);
  };

  // ==========================================
  // DOM ELEMENT REFERENCES
  // ==========================================
  const brandLogoBtn = document.getElementById("brand-logo-btn");
  const btnHeaderCreateCourse = document.getElementById("btn-header-create-course");
  const viewPanels = document.querySelectorAll(".view-panel");

  // Workspace Tabs (Courses, Users & Students, Live Classes)
  const tabBtnCourses = document.getElementById("tab-btn-courses");
  const tabBtnStudents = document.getElementById("tab-btn-students");
  const tabCoursesCount = document.getElementById("tab-courses-count");
  const tabStudentsCount = document.getElementById("tab-students-count");

  // Optional / Header Elements
  const globalCourseSelect = document.getElementById("global-course-select");
  const badgeCoursesCount = document.getElementById("badge-courses-count");
  const tabNavCourseName = document.getElementById("tab-nav-course-name");
  const tabNavCourseDetail = document.getElementById("tab-nav-course-detail");

  // Tab 2: Users & Students Management Elements
  const btnShowEnrollStudent = document.getElementById("btn-show-enroll-student");
  const btnRefreshUsers = document.getElementById("btn-refresh-users");
  const btnHideEnrollStudent = document.getElementById("btn-hide-enroll-student");
  const btnCancelEnrollStudent = document.getElementById("btn-cancel-enroll-student");
  const enrollStudentPanel = document.getElementById("enroll-student-panel");
  const enrollStudentForm = document.getElementById("enroll-student-form");
  const enrollStudentName = document.getElementById("enroll-student-name");
  const enrollStudentEmail = document.getElementById("enroll-student-email");
  const enrollStudentRole = document.getElementById("enroll-student-role");
  const enrollStudentCourse = document.getElementById("enroll-student-course");
  const enrollStudentFeedback = document.getElementById("enroll-student-feedback");
  const studentSearchInput = document.getElementById("student-search-input");
  const studentCourseFilter = document.getElementById("student-course-filter");
  const userStatusFilterPills = document.querySelectorAll("#user-status-filters .user-filter-pill");
  const studentsTableBody = document.getElementById("students-table-body");
  const kpiTotalUsers = document.getElementById("kpi-total-users");
  const kpiTotalStudents = document.getElementById("kpi-total-students");
  const kpiPendingPayments = document.getElementById("kpi-pending-payments");
  const kpiActiveEnrolledCourses = document.getElementById("kpi-active-enrolled-courses");
  const kpiUpiRevenue = document.getElementById("kpi-upi-revenue");
  const kpiAvgProgress = document.getElementById("kpi-avg-progress");
  const paymentsPendingBadge = document.getElementById("payments-pending-badge");
  const paymentsTableBody = document.getElementById("payments-table-body");
  const paymentFilterPills = document.querySelectorAll("#payment-status-filters .user-filter-pill");
  const adminUpiIdInput = document.getElementById("admin-upi-id");
  const adminUpiNameInput = document.getElementById("admin-upi-name");
  const btnSaveUpiConfig = document.getElementById("btn-save-upi-config");
  const upiConfigFeedback = document.getElementById("upi-config-feedback");

  let usersDirectoryCache = [];
  let studentsCache = [];
  let paymentRequestsCache = [];
  let currentUserStatusFilter = "all";
  let currentPaymentStatusFilter = "pending";

  // KPI Dashboard Cards
  const kpiTotalCourses = document.getElementById("kpi-total-courses");
  const kpiTotalLectures = document.getElementById("kpi-total-lectures");
  const kpiTotalResources = document.getElementById("kpi-total-resources");
  const kpiTotalChunks = document.getElementById("kpi-total-chunks");

  // Level 1: All Courses Elements
  const btnShowCreateCourse = document.getElementById("btn-show-create-course");
  const btnHideCreateCourse = document.getElementById("btn-hide-create-course");
  const btnCancelCreateCourse = document.getElementById("btn-cancel-create-course");
  const createCoursePanel = document.getElementById("create-course-panel");
  const createCourseForm = document.getElementById("create-course-form");
  const createCourseFeedback = document.getElementById("create-course-feedback");
  const coursesCardsContainer = document.getElementById("courses-cards-container");
  const courseSearchInput = document.getElementById("course-search-input");
  const courseCategoryFilters = document.querySelectorAll("#course-category-filters .filter-pill");

  // Level 2: Course Detail Workspace Elements
  const btnBackToCourses = document.getElementById("btn-back-to-courses");
  const btnCdRefresh = document.getElementById("btn-cd-refresh");
  const cdBreadcrumbTitle = document.getElementById("cd-breadcrumb-title");
  const cdCourseCategory = document.getElementById("cd-course-category");
  const cdCourseInstructor = document.getElementById("cd-course-instructor");
  const cdCoursePriceBadge = document.getElementById("cd-course-price-badge");
  const btnCdEditPrice = document.getElementById("btn-cd-edit-price");
  const cdCourseLevel = document.getElementById("cd-course-level");
  const cdCourseTitle = document.getElementById("cd-course-title");
  const cdCourseDesc = document.getElementById("cd-course-desc");
  const cdLecturesCount = document.getElementById("cd-lectures-count");
  const cdMaterialsCount = document.getElementById("cd-materials-count");
  const cdLecturesBadge = document.getElementById("cd-lectures-badge");
  const cdCourseMatsBadge = document.getElementById("cd-course-mats-badge");
  const btnCourseUploadVideo = document.getElementById("btn-course-upload-video");
  const btnSectionUploadVideo = document.getElementById("btn-section-upload-video");
  const btnCourseUploadMaterial = document.getElementById("btn-course-upload-material");
  const btnAddCourseLevelMaterial = document.getElementById("btn-add-course-level-material");
  const cdLecturesGrid = document.getElementById("cd-lectures-grid");
  const cdCourseMaterialsGrid = document.getElementById("cd-course-materials-grid");

  // Course Detail Subtabs & Course-Specific Students Elements
  const cdTabBtns = document.querySelectorAll(".cd-tab-btn");
  const cdSubviewPanels = document.querySelectorAll(".cd-subview-panel");
  const cdSubtabVideoCount = document.getElementById("cd-subtab-video-count");
  const cdSubtabMatCount = document.getElementById("cd-subtab-mat-count");
  const cdSubtabStudentsCount = document.getElementById("cd-subtab-students-count");
  const cdEnrolledCountBadge = document.getElementById("cd-enrolled-count-badge");
  const cdStudentsTableBody = document.getElementById("cd-students-table-body");
  const cdKpiEnrolled = document.getElementById("cd-kpi-enrolled");
  const cdKpiAvgProgress = document.getElementById("cd-kpi-avg-progress");
  const cdKpiActive = document.getElementById("cd-kpi-active");
  const cdKpiCompleted = document.getElementById("cd-kpi-completed");
  const btnCdEnrollStudent = document.getElementById("btn-cd-enroll-student");
  const btnQuickAddVideo = document.getElementById("btn-quick-add-video");
  const btnQuickAddResource = document.getElementById("btn-quick-add-resource");

  // Level 3: Modal 1 - Upload Video to Course
  const modalUploadVideo = document.getElementById("modal-upload-video");
  const btnCloseVideoModal = document.getElementById("btn-close-video-modal");
  const btnCancelModalVideo = document.getElementById("btn-cancel-modal-video");
  const modalLectureUploadForm = document.getElementById("modal-lecture-upload-form");
  const modalUploadCourseId = document.getElementById("modal-upload-course-id");
  const modalUploadTargetCourse = document.getElementById("modal-upload-target-course");
  const modalLectureTitleInput = document.getElementById("modal-lecture-title-input");
  const modalBtnModeVault = document.getElementById("modal-btn-mode-vault");
  const modalBtnModeFile = document.getElementById("modal-btn-mode-file");
  const modalBtnModeUrl = document.getElementById("modal-btn-mode-url");
  const modalVaultPickerContainer = document.getElementById("modal-vault-picker-container");
  const modalVaultPickerList = document.getElementById("modal-vault-picker-list");
  const modalBtnRefreshVault = document.getElementById("modal-btn-refresh-vault");
  const modalDropZone = document.getElementById("modal-drop-zone");
  const modalFileInput = document.getElementById("modal-file-input");
  const modalSelectedFileName = document.getElementById("modal-selected-file-name");
  const modalUrlContainer = document.getElementById("modal-url-container");
  const modalMediaUrlInput = document.getElementById("modal-media-url-input");
  const modalStepperProgress = document.getElementById("modal-stepper-progress");
  const modalUploadFeedback = document.getElementById("modal-upload-feedback");
  const modalBtnSubmitVideo = document.getElementById("modal-btn-submit-video");

  // Level 3: Modal 2 - Upload Notes & Assignments (attached to Video or Course)
  const modalUploadMaterial = document.getElementById("modal-upload-material");
  const btnCloseMatModal = document.getElementById("btn-close-mat-modal");
  const btnCancelModalMat = document.getElementById("btn-cancel-modal-mat");
  const modalMaterialUploadForm = document.getElementById("modal-material-upload-form");
  const modalMatCourseId = document.getElementById("modal-mat-course-id");
  const modalMatTargetCourse = document.getElementById("modal-mat-target-course");
  const modalMatLectureId = document.getElementById("modal-mat-lecture-id");
  const modalMatLectureTitle = document.getElementById("modal-mat-lecture-title");
  const modalMatTargetLectureBadge = document.getElementById("modal-mat-target-lecture-badge");
  const modalMatType = document.getElementById("modal-mat-type");
  const modalMatTitle = document.getElementById("modal-mat-title");
  const modalAssignmentExtra = document.getElementById("modal-assignment-extra");
  const modalMatDueDate = document.getElementById("modal-mat-due-date");
  const modalMatMaxPoints = document.getElementById("modal-mat-max-points");
  const modalMatDesc = document.getElementById("modal-mat-desc");
  const modalMatFile = document.getElementById("modal-mat-file");
  const modalMatFeedback = document.getElementById("modal-mat-feedback");
  const modalBtnSubmitMat = document.getElementById("modal-btn-submit-mat");

  // Infrastructure Status Modal Elements
  const settingsModal = document.getElementById("settings-modal");
  const btnSettings = document.getElementById("btn-settings");
  const btnCloseSettings = document.getElementById("btn-close-settings");
  const btnCancelSettings = document.getElementById("btn-cancel-settings");
  const btnRefreshInfra = document.getElementById("btn-refresh-infra");

  // ==========================================
  // 1. PAGE VIEW SWITCHER
  // ==========================================
  function switchView(viewName) {
    viewPanels.forEach(p => {
      if (p.id === `view-${viewName}`) {
        p.classList.add("active");
      } else {
        p.classList.remove("active");
      }
    });

    if (viewName === "courses" || viewName === "course-detail") {
      if (tabBtnCourses) tabBtnCourses.classList.add("active");
      if (tabBtnStudents) tabBtnStudents.classList.remove("active");
    } else if (viewName === "students") {
      if (tabBtnStudents) tabBtnStudents.classList.add("active");
      if (tabBtnCourses) tabBtnCourses.classList.remove("active");
      loadStudents();
    }

    if (viewName === "courses") {
      renderCourseCards(coursesCache);
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Click logo -> go to Courses
  if (brandLogoBtn) {
    brandLogoBtn.addEventListener("click", () => {
      switchView("courses");
    });
  }

  if (tabBtnCourses) {
    tabBtnCourses.addEventListener("click", () => {
      switchView("courses");
    });
  }

  if (tabBtnStudents) {
    tabBtnStudents.addEventListener("click", () => {
      switchView("students");
    });
  }

  // Click header "+ Create Course" button
  if (btnHeaderCreateCourse) {
    btnHeaderCreateCourse.addEventListener("click", () => {
      switchView("courses");
      if (createCoursePanel) {
        createCoursePanel.style.display = "flex";
        document.body.style.overflow = "hidden";
      }
    });
  }

  if (btnBackToCourses) {
    btnBackToCourses.addEventListener("click", () => {
      switchView("courses");
    });
  }

  if (btnCdRefresh) {
    btnCdRefresh.addEventListener("click", () => {
      if (currentCourseId) {
        openCourseWorkspace(currentCourseId);
      }
    });
  }

  // ==========================================
  // 1C. USERS & STUDENTS DIRECTORY MANAGEMENT (Tab 2)
  // ==========================================
  function flattenUsersToStudentsCache(usersList) {
    const flat = [];
    (usersList || []).forEach(u => {
      (u.courses || []).forEach(c => {
        flat.push({
          id: c.enrollment_id,
          user_id: u.user_id || u.id,
          name: u.name,
          email: u.email,
          avatar_url: u.avatar_url || null,
          course_id: c.id,
          course_title: c.title,
          enrolled_date: c.enrolled_date || "",
          progress: `${c.progress || 0}%`,
          status: c.is_completed ? "Completed" : (u.is_banned ? "Suspended" : "Active")
        });
      });
    });
    return flat;
  }

  function buildUsersFromLegacyStudents(enrollmentsList) {
    const map = new Map();
    (enrollmentsList || []).forEach(std => {
      const email = (std.email || "").toLowerCase().trim();
      const key = std.user_id ? String(std.user_id) : (email || String(std.id));
      if (!map.has(key)) {
        map.set(key, {
          id: key,
          user_id: std.user_id || key,
          name: std.name || "Student",
          email: std.email || "",
          avatar_url: std.avatar_url || null,
          role: "student",
          provider: "email",
          email_verified: true,
          is_auth_user: false,
          is_banned: false,
          status: std.status || "Active",
          created_at: std.enrolled_date || "",
          last_sign_in_at: "",
          courses: [],
          enrollment_ids: [],
          courses_count: 0,
          avg_progress: 0
        });
      }
      const userObj = map.get(key);
      const addCourse = (enr) => {
        const cid = enr.course_id || enr.id;
        if (cid && !userObj.courses.some(c => c.id === cid)) {
          userObj.courses.push({
            id: cid,
            title: enr.title || enr.course_title || "Course",
            enrollment_id: enr.enrollment_id || enr.id || std.id,
            enrolled_date: enr.enrolled_date || std.enrolled_date || "",
            progress: parseInt(enr.progress !== undefined ? enr.progress : std.progress) || 0,
            is_completed: false
          });
        }
      };
      if (Array.isArray(std.courses) && std.courses.length > 0) {
        std.courses.forEach(addCourse);
      } else {
        addCourse(std);
      }
    });
    return Array.from(map.values()).map(u => {
      const cnt = u.courses.length;
      u.courses_count = cnt;
      u.avg_progress = cnt > 0 ? Math.round(u.courses.reduce((s, c) => s + c.progress, 0) / cnt) : 0;
      u.enrollment_ids = u.courses.map(c => c.enrollment_id);
      return u;
    });
  }

  async function loadStudents() {
    try {
      const res = await fetch("/api/admin/users");
      if (res.ok) {
        const data = await res.json();
        usersDirectoryCache = Array.isArray(data.users) ? data.users : [];
        studentsCache = flattenUsersToStudentsCache(usersDirectoryCache);
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      console.warn("Admin users endpoint fallback to /api/students:", err);
      try {
        const r2 = await fetch("/api/students");
        if (r2.ok) {
          const data2 = await r2.json();
          studentsCache = Array.isArray(data2) ? data2 : [];
          usersDirectoryCache = buildUsersFromLegacyStudents(studentsCache);
        } else {
          studentsCache = [];
          usersDirectoryCache = [];
        }
      } catch {
        studentsCache = [];
        usersDirectoryCache = [];
      }
    }

    updateStudentKPIs();
    syncStudentCourseDropdowns();
    renderStudentsTable();
    loadPayments();
    loadUpiSettings();
  }
  window.loadUsersDirectory = loadStudents;

  async function loadUpiSettings() {
    if (!adminUpiIdInput) return;
    try {
      const res = await fetch("/api/admin/settings/upi");
      if (!res.ok) return;
      const data = await res.json();
      if (data.upi_id) adminUpiIdInput.value = data.upi_id;
      if (adminUpiNameInput && data.upi_name) adminUpiNameInput.value = data.upi_name;
    } catch {}
  }

  if (btnSaveUpiConfig) {
    btnSaveUpiConfig.addEventListener("click", async () => {
      const upi_id = adminUpiIdInput ? adminUpiIdInput.value.trim() : "";
      const upi_name = adminUpiNameInput ? adminUpiNameInput.value.trim() : "PractQ Education";
      if (!upi_id || !upi_id.includes("@")) {
        alert("Please enter a valid UPI ID (e.g. yourname@oksbi).");
        return;
      }
      btnSaveUpiConfig.disabled = true;
      try {
        const res = await fetch("/api/admin/settings/upi", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ upi_id, upi_name })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || "Failed to save UPI settings");
        if (upiConfigFeedback) {
          upiConfigFeedback.textContent = "✓ UPI Saved";
          setTimeout(() => { upiConfigFeedback.textContent = ""; }, 2500);
        }
      } catch (err) {
        alert("UPI Save failed: " + err.message);
      } finally {
        btnSaveUpiConfig.disabled = false;
      }
    });
  }

  async function loadPayments() {
    if (!paymentsTableBody) return;
    try {
      const res = await fetch("/api/admin/payments");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      paymentRequestsCache = Array.isArray(data.requests) ? data.requests : [];
      const sum = data.summary || {};
      const pendingCount = Number(sum.pending_count || 0);
      const rev = Number(sum.total_revenue || 0);
      if (kpiPendingPayments) kpiPendingPayments.textContent = pendingCount;
      if (kpiUpiRevenue) kpiUpiRevenue.textContent = `₹${rev.toLocaleString("en-IN")}`;
      if (paymentsPendingBadge) paymentsPendingBadge.textContent = `${pendingCount} pending`;
      renderPaymentsTable();
    } catch (err) {
      paymentsTableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 20px; color: var(--text-muted);">Unable to load payment requests right now.</td></tr>`;
    }
  }

  function renderPaymentsTable() {
    if (!paymentsTableBody) return;
    const rows = currentPaymentStatusFilter === "all"
      ? paymentRequestsCache
      : paymentRequestsCache.filter(r => r.status === currentPaymentStatusFilter);

    if (rows.length === 0) {
      paymentsTableBody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 26px; color: var(--text-muted);">
            No ${currentPaymentStatusFilter === "all" ? "" : currentPaymentStatusFilter + " "}payment requests yet.
          </td>
        </tr>`;
      return;
    }

    paymentsTableBody.innerHTML = rows.map(r => {
      const createdAt = r.created_at ? String(r.created_at).slice(0, 16).replace("T", " ") : "—";
      const amt = Number(r.amount || 0);
      const status = (r.status || "pending").toLowerCase();
      return `
        <tr>
          <td>
            <div style="font-weight: 700; color: #f8fafc;">${escapeHtml(r.student_name || "Student")}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted);">${escapeHtml(r.email || "")}</div>
          </td>
          <td>
            <div style="font-weight: 600; color: #e2e8f0;">${escapeHtml(r.course_title || r.course_id)}</div>
            <div style="font-size: 0.78rem; color: #34d399; font-weight: 700;">₹${amt.toLocaleString("en-IN")}</div>
          </td>
          <td>
            <button type="button" class="utr-code-pill btn-copy-utr" data-utr="${escapeHtml(r.utr_number)}" title="Click to copy UTR">
              ${escapeHtml(r.utr_number)} <span>📋</span>
            </button>
          </td>
          <td style="font-size: 0.78rem; color: var(--text-muted);">${escapeHtml(createdAt)}</td>
          <td><span class="payment-status-pill ${escapeHtml(status)}">${escapeHtml(status)}</span></td>
          <td style="text-align: right;">
            ${status === "pending" ? `
              <div class="user-action-group">
                <button type="button" class="btn-approve-payment" data-pay-id="${escapeHtml(r.id)}">✓ Approve &amp; Enroll</button>
                <button type="button" class="btn-reject-payment" data-pay-id="${escapeHtml(r.id)}">✕ Reject</button>
              </div>
            ` : status === "rejected" ? `
              <div class="user-action-group">
                <button type="button" class="btn-approve-payment" data-pay-id="${escapeHtml(r.id)}" title="Override and approve">✓ Approve</button>
              </div>
            ` : `<span style="font-size: 0.78rem; color: #34d399; font-weight: 600;">Enrolled ✓</span>`}
          </td>
        </tr>`;
    }).join("");

    paymentsTableBody.querySelectorAll(".btn-copy-utr").forEach(btn => {
      btn.addEventListener("click", () => {
        const utr = btn.dataset.utr || "";
        if (navigator.clipboard && utr) navigator.clipboard.writeText(utr).catch(() => {});
      });
    });

    paymentsTableBody.querySelectorAll(".btn-approve-payment").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reqId = btn.dataset.payId;
        if (!reqId) return;
        btn.disabled = true;
        btn.textContent = "Approving...";
        try {
          const res = await fetch(`/api/admin/payments/${encodeURIComponent(reqId)}/approve`, { method: "POST" });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || "Approval failed");
          await loadStudents();
        } catch (err) {
          alert("Failed to approve: " + err.message);
          btn.disabled = false;
          btn.textContent = "✓ Approve & Enroll";
        }
      });
    });

    paymentsTableBody.querySelectorAll(".btn-reject-payment").forEach(btn => {
      btn.addEventListener("click", async () => {
        const reqId = btn.dataset.payId;
        if (!reqId) return;
        const reason = prompt("Optional reason for rejecting this UTR:", "UTR mismatch / payment not received");
        if (reason === null) return;
        btn.disabled = true;
        try {
          const res = await fetch(`/api/admin/payments/${encodeURIComponent(reqId)}/reject`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ reason })
          });
          if (!res.ok) throw new Error("Reject failed");
          await loadPayments();
        } catch (err) {
          alert("Failed to reject: " + err.message);
          btn.disabled = false;
        }
      });
    });
  }

  if (paymentFilterPills.length) {
    paymentFilterPills.forEach(pill => {
      pill.addEventListener("click", () => {
        paymentFilterPills.forEach(p => p.classList.remove("active"));
        pill.classList.add("active");
        currentPaymentStatusFilter = pill.dataset.payFilter || "pending";
        renderPaymentsTable();
      });
    });
  }

  function updateStudentKPIs() {
    const totalUsers = usersDirectoryCache.length;
    const enrolledUsersList = usersDirectoryCache.filter(u => (u.courses_count || 0) > 0);
    const enrolledStudents = enrolledUsersList.length;
    const totalEnrollments = usersDirectoryCache.reduce((sum, u) => sum + (u.courses_count || 0), 0);

    if (tabStudentsCount) tabStudentsCount.textContent = totalUsers;
    if (kpiTotalUsers) kpiTotalUsers.textContent = totalUsers;
    if (kpiTotalStudents) kpiTotalStudents.textContent = enrolledStudents;
    if (kpiActiveEnrolledCourses) kpiActiveEnrolledCourses.textContent = totalEnrollments;

    if (kpiAvgProgress) {
      if (enrolledStudents === 0) {
        kpiAvgProgress.textContent = "0%";
      } else {
        const totalProg = enrolledUsersList.reduce((sum, u) => sum + (u.avg_progress || 0), 0);
        kpiAvgProgress.textContent = Math.round(totalProg / enrolledStudents) + "%";
      }
    }
  }

  function syncStudentCourseDropdowns() {
    if (enrollStudentCourse) {
      const prevVal = enrollStudentCourse.value;
      enrollStudentCourse.innerHTML = '<option value="">Account Only (No Course Yet)</option>';
      coursesCache.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c.id;
        opt.textContent = c.title;
        enrollStudentCourse.appendChild(opt);
      });
      if (prevVal) enrollStudentCourse.value = prevVal;
    }

    if (studentCourseFilter) {
      const prevVal = studentCourseFilter.value;
      studentCourseFilter.innerHTML = '<option value="all">All Courses</option>';
      coursesCache.forEach(c => {
        const opt = document.createElement("option");
        opt.value = c.id;
        opt.textContent = c.title;
        studentCourseFilter.appendChild(opt);
      });
      if (prevVal) studentCourseFilter.value = prevVal;
    }
  }

  function renderStudentsTable() {
    if (!studentsTableBody) return;

    const searchTerm = (studentSearchInput?.value || "").toLowerCase().trim();
    const filterCourse = studentCourseFilter?.value || "all";

    const filtered = usersDirectoryCache.filter(u => {
      if (currentUserStatusFilter === "enrolled" && (u.courses_count || 0) === 0) return false;
      if (currentUserStatusFilter === "unenrolled" && (u.courses_count || 0) > 0) return false;
      if (currentUserStatusFilter === "staff" && !["admin", "teacher"].includes((u.role || "").toLowerCase())) return false;
      if (currentUserStatusFilter === "suspended" && !u.is_banned) return false;

      const matchesCourse = filterCourse === "all" ||
        (u.courses || []).some(c => c.id === filterCourse);

      const matchesSearch = !searchTerm ||
        (u.name && u.name.toLowerCase().includes(searchTerm)) ||
        (u.email && u.email.toLowerCase().includes(searchTerm)) ||
        (u.role && u.role.toLowerCase().includes(searchTerm)) ||
        (u.courses || []).some(c => c.title && c.title.toLowerCase().includes(searchTerm));

      return matchesCourse && matchesSearch;
    });

    if (filtered.length === 0) {
      studentsTableBody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 48px; color: var(--text-muted);">
            <div style="font-size: 2rem; margin-bottom: 8px;">👥</div>
            <div style="font-size: 0.95rem; font-weight: 600; color: #fff;">No Users Match Filter</div>
            <p style="font-size: 0.8rem; margin-top: 4px;">Try another filter or click "+ Add / Enroll User" to add someone.</p>
          </td>
        </tr>`;
      return;
    }

    studentsTableBody.innerHTML = filtered.map(u => {
      const uid = u.user_id || u.id;
      const initials = u.name ? u.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2) : "US";
      const avatarHtml = u.avatar_url
        ? `<img src="${escapeHtml(u.avatar_url)}" alt="${escapeHtml(u.name)}" onerror="this.remove();">`
        : initials;
      const joinedDate = u.created_at ? String(u.created_at).slice(0, 10) : "—";
      const unenrolledCourses = coursesCache.filter(c => !(u.courses || []).some(uc => uc.id === c.id));
      const statusClass = u.is_banned ? "suspended" : ((u.courses_count || 0) > 0 ? "active" : "unenrolled");
      const statusLabel = u.is_banned ? "Suspended" : ((u.courses_count || 0) > 0 ? "Enrolled" : "Registered");

      return `
        <tr>
          <td>
            <div class="student-profile">
              <div class="student-avatar">${avatarHtml}</div>
              <div class="student-name-group">
                <span class="student-name">${escapeHtml(u.name)}</span>
                <span class="student-email">${escapeHtml(u.email)}</span>
                <div class="user-meta-sub">
                  <span>${escapeHtml((u.provider || "email").toUpperCase())}</span>
                  <span>&bull;</span>
                  <span>Joined ${escapeHtml(joinedDate)}</span>
                  ${u.email_verified ? `<span class="user-verified-dot">&bull; Verified</span>` : ""}
                </div>
              </div>
            </div>
          </td>
          <td>
            <select class="user-role-select" data-user-id="${escapeHtml(uid)}" title="Change account role">
              <option value="student" ${u.role === "student" ? "selected" : ""}>Student</option>
              <option value="teacher" ${u.role === "teacher" ? "selected" : ""}>Teacher</option>
              <option value="admin" ${u.role === "admin" ? "selected" : ""}>Admin</option>
            </select>
          </td>
          <td>
            <div class="student-courses-cell">
              ${u.courses_count > 0 ? `
                <div class="student-courses-chips">
                  ${(u.courses || []).map(c => `
                    <span class="student-course-badge" title="${escapeHtml(c.title)}">
                      🎓 ${escapeHtml(c.title)}
                      <button type="button" class="btn-remove-course-enr" data-enr-id="${escapeHtml(c.enrollment_id)}" data-student-name="${escapeHtml(u.name)}" data-course-title="${escapeHtml(c.title)}" title="Remove from ${escapeHtml(c.title)}">×</button>
                    </span>
                  `).join("")}
                </div>
              ` : `<span style="font-size: 0.78rem; color: var(--text-muted);">No course assigned</span>`}
              ${unenrolledCourses.length > 0 ? `
                <div class="user-quick-enroll-row">
                  <select class="user-quick-enroll-select" data-user-id="${escapeHtml(uid)}">
                    <option value="">+ Assign course...</option>
                    ${unenrolledCourses.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.title)}</option>`).join("")}
                  </select>
                </div>
              ` : ""}
            </div>
          </td>
          <td>
            <div class="student-progress-wrap">
              <div class="progress-info">
                <span>${u.courses_count || 0} ${u.courses_count === 1 ? "Course" : "Courses"}</span>
                <span>${u.avg_progress || 0}%</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width: ${u.avg_progress || 0}%;"></div>
              </div>
            </div>
          </td>
          <td>
            <span class="student-status-pill ${statusClass}">
              <span class="dot"></span> ${statusLabel}
            </span>
          </td>
          <td style="text-align: right;">
            <div class="user-action-group">
              <button type="button" class="${u.is_banned ? "btn-user-activate" : "btn-user-suspend"} btn-toggle-user-ban" data-user-id="${escapeHtml(uid)}" data-banned="${u.is_banned ? "true" : "false"}" data-user-name="${escapeHtml(u.name)}" title="${u.is_banned ? "Reactivate account" : "Suspend user access"}">
                ${u.is_banned ? "Activate" : "Suspend"}
              </button>
              <button type="button" class="btn-student-delete btn-delete-user-account" data-user-id="${escapeHtml(uid)}" data-user-name="${escapeHtml(u.name)}" data-user-email="${escapeHtml(u.email)}" title="Permanently delete user and all enrollments">
                Delete
              </button>
            </div>
          </td>
        </tr>`;
    }).join("");

    // Role change
    studentsTableBody.querySelectorAll(".user-role-select").forEach(sel => {
      sel.addEventListener("change", async () => {
        const uid = sel.dataset.userId;
        const newRole = sel.value;
        sel.disabled = true;
        try {
          const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role: newRole })
          });
          if (!res.ok) throw new Error("Failed to update role");
          const target = usersDirectoryCache.find(u => (u.user_id || u.id) === uid);
          if (target) target.role = newRole;
        } catch (err) {
          alert("Could not update role: " + err.message);
          await loadStudents();
        } finally {
          sel.disabled = false;
        }
      });
    });

    // Quick assign course
    studentsTableBody.querySelectorAll(".user-quick-enroll-select").forEach(sel => {
      sel.addEventListener("change", async () => {
        const courseId = sel.value;
        const uid = sel.dataset.userId;
        if (!courseId) return;
        sel.disabled = true;
        try {
          const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}/enroll`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ course_id: courseId })
          });
          if (!res.ok) throw new Error("Enrollment failed");
          await loadStudents();
        } catch (err) {
          alert("Failed to assign course: " + err.message);
          sel.value = "";
          sel.disabled = false;
        }
      });
    });

    // Unenroll from a single course chip
    studentsTableBody.querySelectorAll(".btn-remove-course-enr").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const enrId = btn.dataset.enrId;
        const stdName = btn.dataset.studentName || "User";
        const courseTitle = btn.dataset.courseTitle || "course";
        if (!confirm(`Remove ${stdName} from "${courseTitle}"?`)) return;
        try {
          await fetch(`/api/students/${encodeURIComponent(enrId)}`, { method: "DELETE" });
        } catch (err) {
          console.warn("Unenroll error:", err);
        }
        await loadStudents();
      });
    });

    // Suspend / Activate user
    studentsTableBody.querySelectorAll(".btn-toggle-user-ban").forEach(btn => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.userId;
        const currentlyBanned = btn.dataset.banned === "true";
        const userName = btn.dataset.userName || "this user";
        const nextBanned = !currentlyBanned;
        if (!confirm(`${nextBanned ? "Suspend" : "Reactivate"} access for ${userName}?`)) return;
        btn.disabled = true;
        try {
          const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ banned: nextBanned })
          });
          if (!res.ok) throw new Error("Action failed");
          await loadStudents();
        } catch (err) {
          alert("Failed to update user status: " + err.message);
          btn.disabled = false;
        }
      });
    });

    // Permanently delete user account
    studentsTableBody.querySelectorAll(".btn-delete-user-account").forEach(btn => {
      btn.addEventListener("click", async () => {
        const uid = btn.dataset.userId;
        const uName = btn.dataset.userName || "this user";
        const uEmail = btn.dataset.userEmail || "";
        if (!confirm(`Permanently delete "${uName}" (${uEmail}) and all their enrollments/progress? This cannot be undone.`)) return;
        btn.disabled = true;
        btn.textContent = "Deleting...";
        try {
          const res = await fetch(`/api/admin/users/${encodeURIComponent(uid)}`, { method: "DELETE" });
          if (!res.ok) throw new Error("Delete failed");
          await loadStudents();
        } catch (err) {
          alert("Failed to delete user: " + err.message);
          btn.disabled = false;
          btn.textContent = "Delete";
        }
      });
    });
  }

  userStatusFilterPills.forEach(pill => {
    pill.addEventListener("click", () => {
      userStatusFilterPills.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      currentUserStatusFilter = pill.dataset.filter || "all";
      renderStudentsTable();
    });
  });

  if (btnRefreshUsers) {
    btnRefreshUsers.addEventListener("click", loadStudents);
  }

  // Toggle Add / Enroll User Form
  if (btnShowEnrollStudent && enrollStudentPanel) {
    btnShowEnrollStudent.addEventListener("click", () => {
      const isHidden = enrollStudentPanel.style.display === "none";
      enrollStudentPanel.style.display = isHidden ? "block" : "none";
      if (isHidden) {
        syncStudentCourseDropdowns();
        enrollStudentPanel.scrollIntoView({ behavior: "smooth" });
      }
    });
  }

  if (btnHideEnrollStudent && enrollStudentPanel) {
    btnHideEnrollStudent.addEventListener("click", () => {
      enrollStudentPanel.style.display = "none";
    });
  }

  if (btnCancelEnrollStudent && enrollStudentPanel) {
    btnCancelEnrollStudent.addEventListener("click", () => {
      enrollStudentPanel.style.display = "none";
    });
  }

  // Search and Filter Events
  if (studentSearchInput) {
    studentSearchInput.addEventListener("input", renderStudentsTable);
  }

  if (studentCourseFilter) {
    studentCourseFilter.addEventListener("change", renderStudentsTable);
  }

  // Add / Enroll User Form Submit
  if (enrollStudentForm) {
    enrollStudentForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = enrollStudentName ? enrollStudentName.value.trim() : "";
      const email = enrollStudentEmail ? enrollStudentEmail.value.trim() : "";
      const role = enrollStudentRole ? enrollStudentRole.value : "student";
      const courseId = enrollStudentCourse ? enrollStudentCourse.value : "";

      if (!name || !email) {
        if (enrollStudentFeedback) {
          enrollStudentFeedback.textContent = "Full Name and Email are required.";
          enrollStudentFeedback.style.color = "#fda4af";
        }
        return;
      }

      const submitBtn = document.getElementById("btn-submit-enroll-student");
      if (submitBtn) submitBtn.disabled = true;
      if (enrollStudentFeedback) {
        enrollStudentFeedback.textContent = "Saving user account...";
        enrollStudentFeedback.style.color = "#a5b4fc";
      }

      try {
        const res = await fetch("/api/admin/users", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            email,
            role,
            course_id: courseId || null
          })
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.detail || "Could not create user");
        }
        if (enrollStudentFeedback) {
          enrollStudentFeedback.textContent = courseId ? "✓ User saved & enrolled in course!" : "✓ User account created!";
          enrollStudentFeedback.style.color = "#34d399";
        }
        enrollStudentForm.reset();
        await loadStudents();
        setTimeout(() => {
          if (enrollStudentFeedback) enrollStudentFeedback.textContent = "";
          if (enrollStudentPanel) enrollStudentPanel.style.display = "none";
        }, 1200);
      } catch (err) {
        if (enrollStudentFeedback) {
          enrollStudentFeedback.textContent = err.message || "Failed to save user.";
          enrollStudentFeedback.style.color = "#fda4af";
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  // ==========================================
  // 2. LEVEL 1: ALL COURSES CATALOG
  // ==========================================
  async function loadCourses() {
    try {
      const res = await fetch("/api/courses");
      if (res.ok) {
        const data = await res.json();
        coursesCache = Array.isArray(data) ? data : [];
        window.coursesCache = coursesCache;
      } else {
        coursesCache = [];
        window.coursesCache = [];
      }
    } catch (err) {
      console.warn("Could not load courses from backend:", err);
      coursesCache = [];
      window.coursesCache = [];
    }

    if (badgeCoursesCount) badgeCoursesCount.textContent = coursesCache.length;
    if (tabCoursesCount) tabCoursesCount.textContent = coursesCache.length;
    if (kpiTotalCourses) kpiTotalCourses.textContent = coursesCache.length;

    syncGlobalCourseSelect();
    syncStudentCourseDropdowns();
    renderCourseCards(coursesCache);
  }

  function syncGlobalCourseSelect() {
    if (!globalCourseSelect) return;
    globalCourseSelect.innerHTML = "";
    coursesCache.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.id;
      opt.textContent = c.title;
      globalCourseSelect.appendChild(opt);
    });
    if (coursesCache.find(c => c.id === currentCourseId)) {
      globalCourseSelect.value = currentCourseId;
    } else if (coursesCache.length > 0) {
      currentCourseId = coursesCache[0].id;
      globalCourseSelect.value = currentCourseId;
    }
  }

  if (globalCourseSelect) {
    globalCourseSelect.addEventListener("change", (e) => {
      openCourseWorkspace(e.target.value);
    });
  }

  function renderCourseCards(courses) {
    if (!coursesCardsContainer) return;
    coursesCardsContainer.innerHTML = "";

    if (!courses || courses.length === 0) {
      coursesCardsContainer.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; padding: 40px; text-align: center;">
          <div style="font-size: 2.2rem; margin-bottom: 12px;">🎓</div>
          <h3 style="color: #fff; margin-bottom: 8px;">No Courses Created Yet</h3>
          <p style="color: var(--text-muted); max-width: 440px; margin: 0 auto 16px;">
            Click <strong>"+ Create New Course"</strong> above to set up your first university curriculum and upload video lectures.
          </p>
        </div>`;
      return;
    }

    courses.forEach(c => {
      const isActive = c.id === currentCourseId;
      const card = document.createElement("div");
      card.className = `course-card ${isActive ? "is-active" : ""}`;
      
      const thumb = c.thumbnail || "https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800&auto=format&fit=crop&q=80";
      const lessonsCount = allLessonsCache.filter(l => l.course_id === c.id).length || c.total_lessons || 0;
      const category = c.category || "Computer Science";
      const level = c.level || "All Levels";
      const instructor = c.instructor_name || "Course Instructor";

      card.innerHTML = `
        ${isActive ? `<div class="active-ribbon">Active Teaching</div>` : ""}
        <div class="course-thumb-wrap">
          <img src="${thumb}" alt="${escapeHtml(c.title)}" class="course-thumb-img" onerror="this.src='https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=800'">
          <div class="course-thumb-badges">
            <span class="category-tag">${category}</span>
            <span class="level-tag">${level}</span>
          </div>
        </div>
        <div class="course-body">
          <h3 class="course-card-title">${escapeHtml(c.title)}</h3>
          <p class="course-tagline">${escapeHtml(c.tagline || c.description || "High-speed encrypted video lectures and live interactive sessions.")}</p>
          
          <div class="course-instructor-row">
            <div class="instructor-avatar">${instructor.substring(0, 2).toUpperCase()}</div>
            <span class="instructor-name">${instructor}</span>
          </div>

          <div class="course-stats-row">
            <span>🎬 ${lessonsCount} Video Lectures</span>
            <span style="color: ${Number(c.price || 0) > 0 ? '#fcd34d' : '#34d399'}; font-weight: 700;">${Number(c.price || 0) > 0 ? `₹${Number(c.price)}` : 'Free'}</span>
          </div>
        </div>
        <div class="course-card-footer">
          <button class="btn btn-sm btn-primary btn-open-course" data-id="${c.id}" style="width: 100%; justify-content: center;">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
            Open Course Workspace & Videos
          </button>
          <button class="btn btn-sm btn-danger-outline btn-delete-course" data-id="${c.id}" title="Delete Course" style="padding: 6px 10px;">🗑️</button>
        </div>
      `;

      // Click card body or Open button to open course
      card.querySelector(".btn-open-course").addEventListener("click", (e) => {
        e.stopPropagation();
        openCourseWorkspace(c.id);
      });

      card.querySelector(".course-body").addEventListener("click", () => {
        openCourseWorkspace(c.id);
      });

      card.querySelector(".btn-delete-course").addEventListener("click", async (e) => {
        e.stopPropagation();
        if (confirm(`Are you sure you want to delete course "${c.title}" and its associated lectures?`)) {
          await deleteCourse(c.id);
        }
      });

      coursesCardsContainer.appendChild(card);
    });
  }

  async function deleteCourse(courseId) {
    try {
      const res = await fetch(`/api/courses/${courseId}`, { method: "DELETE" });
      if (res.ok) {
        await loadCourses();
        await loadAllLessons();
        if (currentCourseId === courseId && coursesCache.length > 0) {
          openCourseWorkspace(coursesCache[0].id);
        } else {
          switchView("courses");
        }
      } else {
        alert("Failed to delete course.");
      }
    } catch (e) {
      alert("Error deleting course: " + e.message);
    }
  }

  // Course Filter & Search
  if (courseSearchInput) {
    courseSearchInput.addEventListener("input", (e) => {
      const query = e.target.value.toLowerCase().trim();
      const filtered = coursesCache.filter(c => 
        (c.title && c.title.toLowerCase().includes(query)) ||
        (c.category && c.category.toLowerCase().includes(query)) ||
        (c.instructor_name && c.instructor_name.toLowerCase().includes(query))
      );
      renderCourseCards(filtered);
    });
  }

  courseCategoryFilters.forEach(pill => {
    pill.addEventListener("click", () => {
      courseCategoryFilters.forEach(p => p.classList.remove("active"));
      pill.classList.add("active");
      const cat = pill.dataset.category;
      if (cat === "all") {
        renderCourseCards(coursesCache);
      } else {
        const filtered = coursesCache.filter(c => (c.category || "").toLowerCase().includes(cat.toLowerCase()));
        renderCourseCards(filtered);
      }
    });
  });

  // Toggle Create Course Modal
  function openCreateCourseModal() {
    if (createCoursePanel) {
      createCoursePanel.classList.add("active");
      createCoursePanel.style.display = "flex";
      document.body.style.overflow = "hidden";
      const titleInput = document.getElementById("new-course-title");
      if (titleInput) setTimeout(() => titleInput.focus(), 80);
    }
  }
  function closeCreateCourseModal() {
    if (createCoursePanel) {
      createCoursePanel.classList.remove("active");
      createCoursePanel.style.display = "none";
      document.body.style.overflow = "";
    }
  }

  if (btnShowCreateCourse && createCoursePanel) {
    btnShowCreateCourse.addEventListener("click", openCreateCourseModal);
  }
  if (btnHideCreateCourse && createCoursePanel) {
    btnHideCreateCourse.addEventListener("click", closeCreateCourseModal);
  }
  if (btnCancelCreateCourse && createCoursePanel) {
    btnCancelCreateCourse.addEventListener("click", closeCreateCourseModal);
  }

  // Backdrop click to close
  if (createCoursePanel) {
    createCoursePanel.addEventListener("click", (e) => {
      if (e.target === createCoursePanel) closeCreateCourseModal();
    });
  }

  // ESC key to close
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && createCoursePanel && createCoursePanel.style.display === "flex") {
      closeCreateCourseModal();
    }
  });

  // Submit Create Course Form
  if (createCourseForm) {
    createCourseForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = document.getElementById("new-course-title").value.trim();
      const category = document.getElementById("new-course-category").value;
      const level = document.getElementById("new-course-level").value;
      const instructor = document.getElementById("new-course-instructor").value.trim() || "Course Instructor";
      const thumbnail = document.getElementById("new-course-thumbnail").value.trim();
      const tagline = document.getElementById("new-course-tagline").value.trim();
      const desc = document.getElementById("new-course-desc").value.trim();
      const priceVal = Number(document.getElementById("new-course-price")?.value || 0);
      const submitBtn = document.getElementById("btn-submit-course");

      if (!title) {
        alert("Please provide a course title.");
        return;
      }

      submitBtn.disabled = true;
      submitBtn.textContent = "Creating Course...";
      createCourseFeedback.innerHTML = `<span style="color: var(--accent-cyan);">Saving course to Supabase & local store...</span>`;

      try {
        const res = await fetch("/api/courses", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            category,
            level,
            instructor_name: instructor,
            thumbnail,
            tagline,
            description: desc,
            price: isNaN(priceVal) || priceVal < 0 ? 0 : priceVal
          })
        });

        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.detail || "Failed to create course");
        }

        const data = await res.json();
        createCourseFeedback.innerHTML = `<span style="color: var(--accent-emerald);">✓ Course '${title}' created successfully!</span>`;
        createCourseForm.reset();

        setTimeout(() => {
          createCourseFeedback.innerHTML = "";
          closeCreateCourseModal();
        }, 1200);

        await loadCourses();
        if (data.course && data.course.id) {
          openCourseWorkspace(data.course.id);
        }
      } catch (err) {
        createCourseFeedback.innerHTML = `<span style="color: var(--accent-rose);">Error: ${err.message}</span>`;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Create Course";
      }
    });
  }

  // ==========================================
  // 3. LEVEL 2: COURSE WORKSPACE & LECTURES
  // ==========================================
  async function openCourseWorkspace(courseId) {
    currentCourseId = courseId;
    window.currentCourseId = courseId;
    const course = coursesCache.find(c => c.id === courseId);
    if (!course) {
      await loadCourses();
    }
    const activeCourse = coursesCache.find(c => c.id === courseId) || {
      id: courseId,
      title: "Course Workspace",
      category: "Computer Science",
      level: "All Levels",
      instructor_name: "Instructor",
      description: "Manage course lecture videos, notes, and assignments."
    };

    // Update navbar and breadcrumb
    if (tabNavCourseName) tabNavCourseName.textContent = activeCourse.title;
    if (tabNavCourseDetail) tabNavCourseDetail.style.display = "inline-flex";
    if (cdBreadcrumbTitle) cdBreadcrumbTitle.textContent = activeCourse.title;

    // Update course hero banner
    if (cdCourseTitle) cdCourseTitle.textContent = activeCourse.title;
    if (cdCourseCategory) cdCourseCategory.textContent = activeCourse.category || "Computer Science";
    if (cdCourseInstructor) cdCourseInstructor.textContent = activeCourse.instructor_name || "Course Instructor";
    if (cdCoursePriceBadge) {
      const pVal = Number(activeCourse.price || 0);
      cdCoursePriceBadge.textContent = pVal > 0 ? `Paid: ₹${pVal}` : "Free Course";
    }
    if (btnCdEditPrice) {
      btnCdEditPrice.onclick = async () => {
        const curPrice = Number(activeCourse.price || 0);
        const input = prompt(`Enter price in ₹ INR for "${activeCourse.title}" (enter 0 for Free):`, String(curPrice));
        if (input === null) return;
        const nextPrice = Number(input.trim());
        if (isNaN(nextPrice) || nextPrice < 0) {
          alert("Please enter a valid non-negative number.");
          return;
        }
        try {
          const res = await fetch(`/api/admin/courses/${encodeURIComponent(activeCourse.id)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ price: nextPrice })
          });
          if (!res.ok) throw new Error("Failed to update course price");
          await loadCourses();
          openCourseWorkspace(activeCourse.id);
        } catch (err) {
          alert("Could not update price: " + err.message);
        }
      };
    }
    if (cdCourseLevel) cdCourseLevel.textContent = activeCourse.level || "All Levels";
    if (cdCourseDesc) cdCourseDesc.textContent = activeCourse.description || activeCourse.tagline || "High-speed encrypted video lectures and live interactive sessions.";

    if (globalCourseSelect) globalCourseSelect.value = courseId;

    switchView("course-detail");

    // Sync any background video processing jobs for this course from server/storage
    if (typeof syncActiveJobsFromServer === "function") {
      await syncActiveJobsFromServer(courseId);
    }

    // Load and render videos, resources & enrolled students for this course
    await loadCourseLectures(courseId);
    await loadCourseResources(courseId);
    await loadCourseStudents(courseId);

    if (typeof updateCourseUploadButtons === "function") {
      updateCourseUploadButtons(courseId);
    }

    // Reset subtab to Lectures & Videos by default
    const videosTabBtn = document.getElementById("cd-tab-videos");
    if (videosTabBtn) videosTabBtn.click();
  }

  // Connect Course-level "+ Upload Video" buttons
  if (btnCourseUploadVideo) {
    btnCourseUploadVideo.addEventListener("click", () => {
      openUploadVideoModal(currentCourseId);
    });
  }
  if (btnSectionUploadVideo) {
    btnSectionUploadVideo.addEventListener("click", () => {
      openUploadVideoModal(currentCourseId);
    });
  }

  // Connect Course-level "+ Add Notes / Materials" buttons
  if (btnCourseUploadMaterial) {
    btnCourseUploadMaterial.addEventListener("click", () => {
      openUploadMaterialModal(currentCourseId, null, null, "notes");
    });
  }
  if (btnAddCourseLevelMaterial) {
    btnAddCourseLevelMaterial.addEventListener("click", () => {
      openUploadMaterialModal(currentCourseId, null, null, "notes");
    });
  }

  // Fetch all lessons from server
  async function loadAllLessons() {
    try {
      const res = await fetch("/api/lessons");
      if (res.ok) {
        allLessonsCache = await res.json();
        window.allLessonsCache = allLessonsCache;
      }
    } catch (e) {
      console.warn("Could not load all lessons:", e);
    }

    if (!Array.isArray(allLessonsCache)) {
      allLessonsCache = [];
      window.allLessonsCache = [];
    }

    if (kpiTotalLectures) kpiTotalLectures.textContent = allLessonsCache.length;
  }
  window.loadAllLessons = loadAllLessons;

  async function loadCourseLectures(courseId) {
    if (!cdLecturesGrid) return;
    cdLecturesGrid.innerHTML = `<div class="empty-state">Loading course lecture videos...</div>`;

    await loadAllLessons();

    const courseLessons = allLessonsCache.filter(l => l.course_id === courseId);
    if (cdLecturesCount) cdLecturesCount.textContent = courseLessons.length;
    if (cdLecturesBadge) cdLecturesBadge.textContent = `${courseLessons.length} Videos`;
    if (cdSubtabVideoCount) cdSubtabVideoCount.textContent = courseLessons.length;

    renderCourseLectures(courseLessons, courseId);
  }

  function renderCourseLectures(lessons, courseId) {
    if (!cdLecturesGrid) return;
    cdLecturesGrid.innerHTML = "";

    if (!lessons || lessons.length === 0) {
      cdLecturesGrid.innerHTML = `
        <div class="empty-state" style="padding: 40px 24px; text-align: center; border: 2px dashed rgba(99, 102, 241, 0.3); border-radius: var(--radius-lg); background: rgba(18, 25, 45, 0.5);">
          <div style="font-size: 2.4rem; margin-bottom: 12px;">🎬</div>
          <h4 style="font-size: 1.18rem; color: #fff; margin-bottom: 6px;">No Video Lectures Uploaded to this Course Yet</h4>
          <p style="font-size: 0.86rem; color: var(--text-muted); max-width: 520px; margin: 0 auto 18px;">
            Upload an MP4 or pick a video from Google Drive to package AES-128 encrypted HLS segments and stream smoothly to your students.
          </p>
          <button class="btn btn-primary" onclick="(document.getElementById('btn-quick-add-video') || document.getElementById('btn-course-upload-video'))?.click()">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>
            + Upload First Lecture Video
          </button>
        </div>
      `;
      return;
    }

    lessons.forEach((l, idx) => {
      const card = document.createElement("div");
      card.className = "lecture-card-v2";

      const durMin = l.duration_seconds ? Math.floor(l.duration_seconds / 60) : 0;
      const durSec = l.duration_seconds ? (l.duration_seconds % 60) : 0;
      const durFormatted = `${durMin}m ${durSec.toString().padStart(2, "0")}s`;
      const uttLen = l.utterances ? l.utterances.length : 0;

      // Find materials attached to this video (by ID in description or title match)
      const attachedMaterials = courseResourcesCache.filter(r => {
        const desc = r.description || "";
        const title = r.title || "";
        return desc.includes(l.id) || desc.includes(l.title) || title.includes(l.title);
      });

      card.innerHTML = `
        <div class="lecture-card-v2-header">
          <div class="lecture-title-group">
            <div class="lecture-play-icon" title="Lecture Video">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5 3 19 12 5 21 5 3"></polygon>
              </svg>
            </div>
            <div class="lecture-info-col">
              <h4>${escapeHtml(l.title)}</h4>
              <div class="lecture-meta-badges">
                <span class="badge-duration">⏱️ ${durFormatted}</span>
                ${l.processing_status === "indexing" 
                  ? `<span class="badge-indexing" style="background: rgba(245, 158, 11, 0.2); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.4); padding: 3px 8px; border-radius: 6px; font-size: 0.75rem; font-weight: 600; display: inline-flex; align-items: center; gap: 4px;"><span class="processing-pulse-dot" style="background: #fbbf24; width: 7px; height: 7px;"></span> ⏳ Packaging HLS...</span>` 
                  : `<span class="badge-ready">✓ Ready</span>`}
                ${attachedMaterials.length > 0 ? `<span class="badge-materials-count">📁 ${attachedMaterials.length} Attached</span>` : ''}
              </div>
            </div>
          </div>
          <div class="lecture-card-v2-actions">
            <button class="btn btn-sm btn-secondary btn-upload-lecture-notes" data-id="${l.id}" title="Attach PDF / notes to this lecture">
              + Attach Note
            </button>
            <button class="btn btn-sm btn-danger-outline btn-delete-lecture" data-id="${l.id}" title="Delete Lecture">
              🗑️
            </button>
          </div>
        </div>

        ${attachedMaterials.length > 0 ? `
        <!-- Attached Notes & Assignments Section -->
        <div class="attached-materials-box" style="margin-top: 10px;">
          <div class="attached-materials-label">
            <span>📎 Attached Files:</span>
          </div>
          <div class="attached-materials-list" id="attached-list-${l.id}">
            ${attachedMaterials.map(m => {
              const type = (m.file_type || "pdf").toLowerCase();
              const isHw = type.includes("assignment");
              const icon = isHw ? "📝" : type.includes("slide") ? "📊" : type.includes("lab") || type.includes("zip") ? "💻" : "📘";
              return `
                <div class="attached-mat-pill">
                  <span>${icon}</span>
                  <a href="${m.download_url}" target="_blank" rel="noopener noreferrer" style="color: inherit; text-decoration: none;" title="Download / Open file">
                    <strong>${escapeHtml(m.title)}</strong> (${m.file_size || "Doc"})
                  </a>
                  <button class="btn-delete-mat-pill" data-id="${m.id}" title="Remove file" style="background: none; border: none; color: rgba(255,255,255,0.4); cursor: pointer; padding: 0 4px; font-weight: 700;">&times;</button>
                </div>
              `;
            }).join("")}
          </div>
        </div>
        ` : ''}
      `;

      const btnUploadNotes = card.querySelector(".btn-upload-lecture-notes");
      if (btnUploadNotes) {
        btnUploadNotes.addEventListener("click", () => {
          openUploadMaterialModal(courseId, l.id, l.title, "notes");
        });
      }

      card.querySelector(".btn-delete-lecture").addEventListener("click", async () => {
        if (confirm(`Delete lecture "${l.title}"?`)) {
          await fetch(`/api/lessons/${l.id}`, { method: "DELETE" });
          await loadCourseLectures(courseId);
        }
      });

      card.querySelectorAll(".btn-delete-mat-pill").forEach(delBtn => {
        delBtn.addEventListener("click", async (e) => {
          e.stopPropagation();
          const matId = delBtn.dataset.id;
          if (confirm("Remove this attached file?")) {
            await fetch(`/api/resources/${matId}`, { method: "DELETE" });
            await loadCourseResources(courseId);
            await loadCourseLectures(courseId);
          }
        });
      });

      cdLecturesGrid.appendChild(card);
    });
  }

  // Load Course-wide Resources
  async function loadCourseResources(courseId) {
    try {
      const res = await fetch(`/api/courses/${courseId}/resources`);
      if (res.ok) {
        courseResourcesCache = await res.json();
      }
    } catch (e) {
      console.warn("Could not load resources from backend:", e);
    }

    if (cdMaterialsCount) cdMaterialsCount.textContent = courseResourcesCache.length;
    if (kpiTotalResources) kpiTotalResources.textContent = courseResourcesCache.length;
    if (cdSubtabMatCount) cdSubtabMatCount.textContent = courseResourcesCache.length;

    // Filter course-level materials (not tagged with a specific lecture)
    const courseLevelMaterials = courseResourcesCache.filter(r => {
      const desc = r.description || "";
      return !desc.includes("[Lecture:");
    });

    if (cdCourseMatsBadge) cdCourseMatsBadge.textContent = `${courseLevelMaterials.length} Documents`;
    renderCourseLevelMaterials(courseLevelMaterials);
  }

  function renderCourseLevelMaterials(materials) {
    if (!cdCourseMaterialsGrid) return;
    cdCourseMaterialsGrid.innerHTML = "";

    if (!materials || materials.length === 0) {
      cdCourseMaterialsGrid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; font-size: 0.85rem; color: var(--text-dim);">
          No general course-level syllabus or cheatsheets uploaded yet. Use the button above to upload.
        </div>
      `;
      return;
    }

    materials.forEach(m => {
      const card = document.createElement("div");
      const rawType = (m.file_type || "pdf").toLowerCase();
      const isAssignment = rawType.includes("assignment");
      card.className = `material-card ${isAssignment ? "assignment" : rawType}`;

      const iconLabel = isAssignment ? "HW" : rawType.includes("slide") ? "PPT" : rawType.includes("lab") || rawType.includes("zip") ? "CODE" : "PDF";

      card.innerHTML = `
        <div class="mat-card-header">
          <div class="mat-icon-badge ${rawType}">${iconLabel}</div>
          <div class="mat-info">
            <h4 class="mat-title">${escapeHtml(m.title)}</h4>
            <div class="mat-meta-row">
              <span>${m.file_size || "Document"}</span>
              <span>&bull;</span>
              <span>Supabase Storage</span>
            </div>
          </div>
        </div>
        <p class="mat-desc">${escapeHtml(m.description || "Course material")}</p>
        <div class="mat-actions-row">
          <a href="${m.download_url}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">
            Download / View
          </a>
          <button class="btn btn-sm btn-danger-outline btn-del-gen-mat" data-id="${m.id}">🗑️</button>
        </div>
      `;

      card.querySelector(".btn-del-gen-mat").addEventListener("click", async () => {
        if (confirm(`Delete material "${m.title}"?`)) {
          await fetch(`/api/resources/${m.id}`, { method: "DELETE" });
          await loadCourseResources(currentCourseId);
          await loadCourseLectures(currentCourseId);
        }
      });

      cdCourseMaterialsGrid.appendChild(card);
    });
  }

  // Course Detail Subtabs Switching Logic
  cdTabBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-target");
      cdTabBtns.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");

      cdSubviewPanels.forEach(panel => {
        if (panel.id === targetId) {
          panel.style.display = "block";
          panel.classList.add("active");
        } else {
          panel.style.display = "none";
          panel.classList.remove("active");
        }
      });
    });
  });

  // Quick Action Buttons inside Course Workspace
  if (btnQuickAddVideo) {
    btnQuickAddVideo.addEventListener("click", () => {
      openUploadVideoModal(currentCourseId);
    });
  }
  if (btnQuickAddResource) {
    btnQuickAddResource.addEventListener("click", () => {
      openUploadMaterialModal(currentCourseId, null, null, "notes");
    });
  }
  if (btnCdEnrollStudent) {
    btnCdEnrollStudent.addEventListener("click", () => {
      switchView("students");
      const enrollPanel = document.getElementById("enroll-student-panel");
      if (enrollPanel) enrollPanel.style.display = "block";
      const enrollCourseSelect = document.getElementById("enroll-student-course");
      if (enrollCourseSelect && currentCourseId) {
        enrollCourseSelect.value = currentCourseId;
      }
    });
  }

  // Load and Render Enrolled Students for this specific Course
  async function loadCourseStudents(courseId) {
    if (!studentsCache || studentsCache.length === 0) {
      try {
        const res = await fetch("/api/students");
        if (res.ok) {
          studentsCache = await res.json();
        }
      } catch (err) {
        console.warn("Could not fetch students:", err);
      }
    }

    const courseObj = coursesCache.find(c => c.id === courseId);
    const courseTitle = courseObj ? courseObj.title : "";

    const enrolledStudents = (studentsCache || []).filter(s => {
      return s.course_id === courseId || (courseTitle && s.course_title === courseTitle);
    });

    const totalCourseStudents = enrolledStudents.length;
    if (cdSubtabStudentsCount) cdSubtabStudentsCount.textContent = totalCourseStudents;
    if (cdEnrolledCountBadge) cdEnrolledCountBadge.textContent = `${totalCourseStudents} Students`;
    if (cdKpiEnrolled) cdKpiEnrolled.textContent = totalCourseStudents;

    // Average Progress Calculation
    let avgProg = 0;
    let completedCount = 0;
    if (totalCourseStudents > 0) {
      const sumProg = enrolledStudents.reduce((acc, s) => {
        const p = parseInt(s.progress) || 0;
        if (p >= 100 || s.status === "Completed") completedCount++;
        return acc + p;
      }, 0);
      avgProg = Math.round(sumProg / totalCourseStudents);
    }
    const inProgressCount = Math.max(0, totalCourseStudents - completedCount);
    if (cdKpiAvgProgress) cdKpiAvgProgress.textContent = `${avgProg}%`;
    if (cdKpiActive) cdKpiActive.textContent = inProgressCount;
    if (cdKpiCompleted) cdKpiCompleted.textContent = completedCount;

    renderCourseStudentsTable(enrolledStudents);
  }

  function renderCourseStudentsTable(students) {
    if (!cdStudentsTableBody) return;
    cdStudentsTableBody.innerHTML = "";

    if (!students || students.length === 0) {
      cdStudentsTableBody.innerHTML = `
        <tr>
          <td colspan="5" style="text-align: center; padding: 40px; color: var(--text-muted);">
            <div style="font-size: 2rem; margin-bottom: 8px;">👥</div>
            <div style="font-size: 0.95rem; font-weight: 600; color: #fff;">No Students Enrolled in this Course Yet</div>
            <div style="font-size: 0.8rem; margin-top: 4px;">Click "+ Enroll Student to this Course" above to add students.</div>
          </td>
        </tr>
      `;
      return;
    }

    cdStudentsTableBody.innerHTML = students.map(std => {
      const initials = std.name ? std.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2) : "ST";
      const progressNum = parseInt(std.progress) || 0;
      const avatarHtml = std.avatar_url
        ? `<img src="${escapeHtml(std.avatar_url)}" alt="${escapeHtml(std.name)}" onerror="this.remove();">`
        : initials;

      return `
        <tr>
          <td>
            <div class="student-profile">
              <div class="student-avatar">${avatarHtml}</div>
              <div class="student-name-group">
                <span class="student-name">${escapeHtml(std.name)}</span>
                <span class="student-email">${escapeHtml(std.email)}</span>
              </div>
            </div>
          </td>
          <td style="color: var(--text-muted); font-size: 0.82rem; white-space: nowrap;">
            ${escapeHtml(std.enrolled_date || '—')}
          </td>
          <td>
            <div class="student-progress-wrap" style="min-width: 140px;">
              <div class="progress-info">
                <span>Progress</span>
                <span style="color: #67e8f9; font-weight: 700;">${progressNum}%</span>
              </div>
              <div class="progress-track" style="height: 7px;">
                <div class="progress-fill" style="width: ${progressNum}%;"></div>
              </div>
            </div>
          </td>
          <td>
            <span class="student-status-pill ${progressNum >= 100 || std.status === 'Completed' ? '' : 'active'}" style="${progressNum >= 100 ? 'background: rgba(16, 185, 129, 0.2); color: #6ee7b7;' : ''}">
              <span class="dot"></span> ${escapeHtml(std.status || (progressNum >= 100 ? 'Completed' : 'Active'))}
            </span>
          </td>
          <td style="text-align: right;">
            <button class="btn-student-delete btn-cd-student-del" data-student-id="${std.id}" title="Unenroll Student from this course">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              Unenroll
            </button>
          </td>
        </tr>
      `;
    }).join("");

    // Unenroll actions inside course student table
    cdStudentsTableBody.querySelectorAll(".btn-cd-student-del").forEach(btn => {
      btn.addEventListener("click", async () => {
        const studentId = btn.dataset.studentId;
        const targetStd = studentsCache.find(s => s.id === studentId);
        const sName = targetStd ? targetStd.name : "this student";

        if (confirm(`Unenroll ${sName} from this course?`)) {
          try {
            await fetch(`/api/students/${studentId}`, { method: "DELETE" });
          } catch (e) {
            console.warn("Delete student request failed:", e);
          }
          studentsCache = studentsCache.filter(s => s.id !== studentId);
          await loadCourseStudents(currentCourseId);
          renderStudentsTable();
        }
      });
    });
  }

  // ==========================================
  // 4. MODAL 1: UPLOAD VIDEO TO COURSE (DRIVE VAULT ZERO-DISK STREAMING)
  // ==========================================
  async function loadModalDriveFiles() {
    if (!modalVaultPickerList) return;
    modalVaultPickerList.innerHTML = `<div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 0.82rem;">Loading files from Google Drive...</div>`;
    try {
      const res = await fetch("/api/drive/files");
      const data = await res.json();
      const files = data.files || [];
      if (!files.length) {
        modalVaultPickerList.innerHTML = `
          <div style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 0.82rem;">
            No files found in central Drive folder.<br>
            <a href="https://drive.google.com/drive/folders/1VDrNYA5GE6l9h21D2Co0HuuuD87Ain6d" target="_blank" rel="noopener noreferrer" style="color: #38d399; font-weight: 600; text-decoration: underline; margin-top: 6px; display: inline-block;">
              📁 Open Folder to Drag & Drop Videos
            </a>
          </div>
        `;
        return;
      }

      modalVaultPickerList.innerHTML = "";
      files.forEach(f => {
        const item = document.createElement("div");
        item.className = "vault-picker-item";
        const sizeMb = f.size ? (parseInt(f.size, 10) / (1024 * 1024)).toFixed(1) : "?";
        const isVideo = f.mimeType?.includes("video") || f.name.match(/\.(mp4|webm|mkv|mov|avi)$/i);
        const icon = isVideo ? "📹" : "📄";

        item.innerHTML = `
          <div style="display: flex; align-items: center; gap: 9px; overflow: hidden;">
            <span style="font-size: 1.15rem; flex-shrink: 0;">${icon}</span>
            <div style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
              <div style="font-size: 0.82rem; font-weight: 600; color: #fff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${f.name}</div>
              <div style="font-size: 0.7rem; color: var(--text-muted);">${f.mimeType || "media"}</div>
            </div>
          </div>
          <span style="font-size: 0.72rem; color: var(--text-dim); background: rgba(255,255,255,0.06); padding: 2px 8px; border-radius: 6px; flex-shrink: 0;">${sizeMb} MB</span>
        `;

        item.addEventListener("click", () => {
          document.querySelectorAll("#modal-vault-picker-list .vault-picker-item").forEach(el => el.classList.remove("selected"));
          item.classList.add("selected");
          modalMediaUrlInput.value = `https://drive.google.com/file/d/${f.id}/view`;
          modalLectureTitleInput.value = f.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
          if (modalUploadFeedback) {
            modalUploadFeedback.innerHTML = `<span style="color: var(--accent-emerald); font-size: 0.76rem;">✓ Selected: <strong>${f.name}</strong> (Ready to Ingest)</span>`;
          }
        });
        modalVaultPickerList.appendChild(item);
      });
    } catch (err) {
      modalVaultPickerList.innerHTML = `<div style="padding: 16px; text-align: center; color: var(--accent-rose); font-size: 0.82rem;">Could not load Drive files: ${err.message}</div>`;
    }
  }

  // ============================================================
  // BACKGROUND VIDEO INGESTION TRACKER (Survives laptop/browser close)
  // ============================================================
  const ACTIVE_JOBS_STORAGE_KEY = "climbup_active_video_jobs";
  let activeVideoJobs = {}; // courseId -> { jobId, lessonId, title, stage, progressPercent, stageMessage, status, startedAt }
  let activeJobsPollingTimer = null;

  function loadStoredActiveJobs() {
    try {
      localStorage.removeItem(ACTIVE_JOBS_STORAGE_KEY);
      activeVideoJobs = {};
    } catch (e) {
      activeVideoJobs = {};
    }
  }

  function saveStoredActiveJobs() {
    try {
      localStorage.setItem(ACTIVE_JOBS_STORAGE_KEY, JSON.stringify(activeVideoJobs));
    } catch (e) {}
  }

  function clearActiveJob(courseId) {
    if (activeVideoJobs[courseId]) {
      delete activeVideoJobs[courseId];
      saveStoredActiveJobs();
    }
  }

  function formatStageDisplay(stage, progressPct) {
    const s = (stage || "").toUpperCase();
    if (s === "QUEUED" || s === "VERIFYING_SOURCE") {
      return { stageIndex: 1, shortLabel: "Verifying Source", fullLabel: "Verify Source & Drive Permissions", stepNum: 1 };
    } else if (s === "HLS_PACKAGING") {
      return { stageIndex: 2, shortLabel: "HLS Packaging", fullLabel: "AES-128 Encrypted HLS Packaging", stepNum: 2 };
    } else if (s === "R2_SYNC") {
      return { stageIndex: 3, shortLabel: "Cloudflare R2 Sync", fullLabel: "Cloudflare R2 Edge CDN Sync", stepNum: 3 };
    } else if (s === "CATALOG_SYNC") {
      return { stageIndex: 4, shortLabel: "Publishing Stream", fullLabel: "Publish to Course Stream Catalog", stepNum: 4 };
    } else if (s === "COMPLETED") {
      return { stageIndex: 4, shortLabel: "Stream Ready", fullLabel: "✓ Ready for Streaming", stepNum: 4 };
    }
    return { stageIndex: 1, shortLabel: "Packaging", fullLabel: stage || "Video Packaging Pipeline", stepNum: 1 };
  }

  function updateCourseUploadButtons(courseId) {
    if (!courseId || courseId !== currentCourseId) return;

    const sectionBtn = document.getElementById("btn-section-upload-video");
    const quickBtn = document.getElementById("btn-quick-add-video");

    // Keep standard "+ Upload Video" buttons visible and accessible at all times
    if (sectionBtn) {
      sectionBtn.className = "btn btn-primary";
      sectionBtn.title = "Upload and process video lecture";
      sectionBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>
        + Upload Video
      `;
    }
    if (quickBtn) {
      quickBtn.className = "btn btn-sm btn-primary";
      quickBtn.title = "Upload and process video lecture";
      quickBtn.innerHTML = `
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"></polygon><rect x="1" y="5" width="15" height="14" rx="2" ry="2"></rect></svg>
        + Upload Video
      `;
    }
  }

  function updateModalPipelineUIIfOpen(courseId, jobData) {
    if (modalUploadVideo.style.display !== "flex") return;
    if (modalUploadCourseId.value !== courseId) return;

    const s1 = document.getElementById("modal-step-1");
    const s2 = document.getElementById("modal-step-2");
    const s3 = document.getElementById("modal-step-3");
    const s4 = document.getElementById("modal-step-4");
    if (!s1 || !s2 || !s3 || !s4) return;

    const stage = (jobData.current_stage || jobData.stage || "").toUpperCase();
    const status = jobData.status || "IN_PROGRESS";
    const pct = jobData.progress_percent || 0;
    const stageMsg = jobData.stage_message || "";

    modalUploadFeedback.innerHTML = `<span style="color: var(--accent-cyan); font-weight: 600;">⚡ ${stageMsg || `Processing (${pct}%)...`}</span>`;

    if (stage === "QUEUED" || stage === "VERIFYING_SOURCE") {
      s1.className = "step-item processing"; s1.querySelector(".step-status").textContent = "Verifying...";
      s2.className = "step-item"; s2.querySelector(".step-status").textContent = "Pending";
      s3.className = "step-item"; s3.querySelector(".step-status").textContent = "Pending";
      s4.className = "step-item"; s4.querySelector(".step-status").textContent = "Pending";
    } else if (stage === "HLS_PACKAGING") {
      s1.className = "step-item completed"; s1.querySelector(".step-status").textContent = "Done";
      s2.className = "step-item processing"; s2.querySelector(".step-status").textContent = "Encrypting...";
      s3.className = "step-item"; s3.querySelector(".step-status").textContent = "Pending";
      s4.className = "step-item"; s4.querySelector(".step-status").textContent = "Pending";
    } else if (stage === "R2_SYNC") {
      s1.className = "step-item completed"; s1.querySelector(".step-status").textContent = "Done";
      s2.className = "step-item completed"; s2.querySelector(".step-status").textContent = "Done";
      s3.className = "step-item processing"; s3.querySelector(".step-status").textContent = "Syncing R2...";
      s4.className = "step-item"; s4.querySelector(".step-status").textContent = "Pending";
    } else if (stage === "CATALOG_SYNC") {
      s1.className = "step-item completed"; s1.querySelector(".step-status").textContent = "Done";
      s2.className = "step-item completed"; s2.querySelector(".step-status").textContent = "Done";
      s3.className = "step-item completed"; s3.querySelector(".step-status").textContent = "Done";
      s4.className = "step-item processing"; s4.querySelector(".step-status").textContent = "Publishing...";
    }

    if (status === "COMPLETED") {
      s1.className = "step-item completed"; s1.querySelector(".step-status").textContent = "Done";
      s2.className = "step-item completed"; s2.querySelector(".step-status").textContent = "Done";
      s3.className = "step-item completed"; s3.querySelector(".step-status").textContent = "Done";
      s4.className = "step-item completed"; s4.querySelector(".step-status").textContent = "Ready";
      modalUploadFeedback.innerHTML = `<span style="color: var(--accent-emerald); font-weight: 700;">🎉 Video packaged & ready for encrypted HLS streaming!</span>`;
    } else if (status === "FAILED") {
      modalUploadFeedback.innerHTML = `
        <div style="color: var(--accent-rose); margin-bottom: 8px;">Error: ${escapeHtml(jobData.error_message || "Video processing failed")}</div>
        <button type="button" class="btn btn-secondary btn-sm" id="btn-retry-pipeline-job" style="margin-top: 4px;">🔄 Retry from Checkpoint</button>
      `;
      const retryBtn = document.getElementById("btn-retry-pipeline-job");
      if (retryBtn) {
        retryBtn.addEventListener("click", async () => {
          retryBtn.disabled = true;
          retryBtn.textContent = "Retrying...";
          await fetch(`/api/jobs/${jobData.id}/retry`, { method: "POST" });
          activeVideoJobs[courseId].status = "IN_PROGRESS";
          saveStoredActiveJobs();
          updateCourseUploadButtons(courseId);
        });
      }
    }
  }

  async function pollActiveJobs() {
    const courseIds = Object.keys(activeVideoJobs);
    if (courseIds.length === 0) {
      if (activeJobsPollingTimer) {
        clearInterval(activeJobsPollingTimer);
        activeJobsPollingTimer = null;
      }
      return;
    }

    for (const cId of courseIds) {
      const activeJob = activeVideoJobs[cId];
      if (!activeJob || !activeJob.jobId) continue;
      if (activeJob.status === "COMPLETED" || activeJob.status === "CANCELLED") continue;

      try {
        const res = await fetch(`/api/jobs/${activeJob.jobId}`);
        if (!res.ok) continue;
        const jobData = await res.json();

        activeJob.stage = jobData.current_stage || jobData.stage || activeJob.stage;
        activeJob.status = jobData.status || activeJob.status;
        activeJob.progressPercent = jobData.progress_percent ?? activeJob.progressPercent;
        activeJob.stageMessage = jobData.stage_message || activeJob.stageMessage;
        activeJob.errorMessage = jobData.error_message;

        saveStoredActiveJobs();
        updateCourseUploadButtons(cId);
        updateModalPipelineUIIfOpen(cId, jobData);

        if (activeJob.status === "COMPLETED") {
          if (cId === currentCourseId && typeof loadCourseLectures === "function") {
            loadCourseLectures(cId);
          }
          setTimeout(() => {
            clearActiveJob(cId);
            updateCourseUploadButtons(cId);
          }, 4000);
        }
      } catch (err) {
        console.warn("Poll active job error:", err);
      }
    }
  }

  function startBackgroundPolling() {
    if (!activeJobsPollingTimer) {
      activeJobsPollingTimer = setInterval(pollActiveJobs, 2500);
    }
    // Immediate first tick
    pollActiveJobs();
  }

  async function syncActiveJobsFromServer(courseId) {
    if (!courseId) return;
    loadStoredActiveJobs();
    try {
      const res = await fetch(`/api/jobs?course_id=${encodeURIComponent(courseId)}&limit=5`);
      if (res.ok) {
        const recentJobs = await res.json();
        if (Array.isArray(recentJobs) && recentJobs.length > 0) {
          const liveJob = recentJobs.find(j => j.status === "IN_PROGRESS" || j.status === "QUEUED");
          if (liveJob) {
            activeVideoJobs[courseId] = {
              jobId: liveJob.id,
              lessonId: liveJob.lesson_id,
              title: liveJob.title || "Lecture Video",
              stage: liveJob.current_stage || liveJob.stage || "QUEUED",
              status: liveJob.status,
              progressPercent: liveJob.progress_percent || 10,
              stageMessage: liveJob.stage_message || "",
              startedAt: Date.now()
            };
            saveStoredActiveJobs();
            startBackgroundPolling();
          } else if (activeVideoJobs[courseId] && (activeVideoJobs[courseId].status === "IN_PROGRESS" || activeVideoJobs[courseId].status === "QUEUED")) {
            const finishedJob = recentJobs.find(j => j.id === activeVideoJobs[courseId].jobId);
            if (finishedJob && finishedJob.status === "COMPLETED") {
              activeVideoJobs[courseId].status = "COMPLETED";
              activeVideoJobs[courseId].progressPercent = 100;
              saveStoredActiveJobs();
              setTimeout(() => {
                clearActiveJob(courseId);
                updateCourseUploadButtons(courseId);
              }, 3000);
            }
          }
        }
      }
    } catch (e) {
      console.warn("syncActiveJobsFromServer error:", e);
    }
    updateCourseUploadButtons(courseId);
  }

  // Load active jobs and start poller on init
  loadStoredActiveJobs();
  startBackgroundPolling();

  function openUploadVideoModal(courseId) {
    const course = coursesCache.find(c => c.id === courseId);
    const courseTitle = course ? course.title : "Current Course";

    modalUploadCourseId.value = courseId;
    modalUploadTargetCourse.textContent = courseTitle;

    const titleGroup = modalLectureTitleInput ? modalLectureTitleInput.closest(".form-group") : null;
    const methodHeader = document.querySelector(".ingest-methods-header");
    const bgBanner = document.getElementById("modal-pipeline-bg-banner");
    if (bgBanner) bgBanner.style.display = "none";

    if (titleGroup) titleGroup.style.display = "block";
    if (methodHeader) methodHeader.style.display = "block";

    modalLectureTitleInput.value = "";
    modalMediaUrlInput.value = "";
    modalSelectedVideoFile = null;
    modalSelectedFileName.textContent = "Supports MP4, WebM, MKV, MP3, WAV (Direct 0-disk streaming)";
    modalStepperProgress.style.display = "none";
    modalUploadFeedback.innerHTML = "";

    modalBtnSubmitVideo.style.display = "inline-flex";
    modalBtnSubmitVideo.disabled = false;
    modalBtnSubmitVideo.textContent = "Process & Ingest Lecture";
    btnCancelModalVideo.textContent = "Cancel";
    btnCancelModalVideo.className = "btn btn-secondary";

    // Default to Direct File Upload mode (Auto-synced to 5TB Drive Vault + RAG)
    modalVideoMode = "file";
    if (modalBtnModeFile) modalBtnModeFile.classList.add("active");
    if (modalBtnModeVault) modalBtnModeVault.classList.remove("active");
    if (modalBtnModeUrl) modalBtnModeUrl.classList.remove("active");
    if (modalDropZone) modalDropZone.style.display = "flex";
    if (modalVaultPickerContainer) modalVaultPickerContainer.style.display = "none";
    if (modalUrlContainer) modalUrlContainer.style.display = "none";

    modalUploadVideo.style.display = "flex";
  }

  if (btnCloseVideoModal) btnCloseVideoModal.addEventListener("click", () => modalUploadVideo.style.display = "none");
  if (btnCancelModalVideo) btnCancelModalVideo.addEventListener("click", () => modalUploadVideo.style.display = "none");

  if (modalBtnModeVault) {
    modalBtnModeVault.addEventListener("click", () => {
      modalVideoMode = "vault";
      modalBtnModeVault.classList.add("active");
      if (modalBtnModeUrl) modalBtnModeUrl.classList.remove("active");
      if (modalBtnModeFile) modalBtnModeFile.classList.remove("active");
      if (modalVaultPickerContainer) modalVaultPickerContainer.style.display = "flex";
      if (modalUrlContainer) modalUrlContainer.style.display = "none";
      if (modalDropZone) modalDropZone.style.display = "none";
      loadModalDriveFiles();
    });
  }

  if (modalBtnModeUrl) {
    modalBtnModeUrl.addEventListener("click", () => {
      modalVideoMode = "url";
      modalBtnModeUrl.classList.add("active");
      if (modalBtnModeVault) modalBtnModeVault.classList.remove("active");
      if (modalBtnModeFile) modalBtnModeFile.classList.remove("active");
      if (modalVaultPickerContainer) modalVaultPickerContainer.style.display = "none";
      if (modalUrlContainer) modalUrlContainer.style.display = "flex";
      if (modalDropZone) modalDropZone.style.display = "none";
    });
  }

  if (modalBtnModeFile) {
    modalBtnModeFile.addEventListener("click", () => {
      modalVideoMode = "file";
      modalBtnModeFile.classList.add("active");
      if (modalBtnModeVault) modalBtnModeVault.classList.remove("active");
      if (modalBtnModeUrl) modalBtnModeUrl.classList.remove("active");
      if (modalVaultPickerContainer) modalVaultPickerContainer.style.display = "none";
      if (modalUrlContainer) modalUrlContainer.style.display = "none";
      if (modalDropZone) modalDropZone.style.display = "flex";
    });
  }

  if (modalBtnRefreshVault) {
    modalBtnRefreshVault.addEventListener("click", () => {
      loadModalDriveFiles();
    });
  }

  // Dropzone handling in modal
  if (modalDropZone && modalFileInput) {
    modalDropZone.addEventListener("click", () => modalFileInput.click());
    modalFileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files.length > 0) {
        modalSelectedVideoFile = e.target.files[0];
        const sizeMb = (modalSelectedVideoFile.size / (1024 * 1024)).toFixed(1);
        modalSelectedFileName.textContent = `Selected: ${modalSelectedVideoFile.name} (${sizeMb} MB) - Ready to process`;
        if (!modalLectureTitleInput.value) {
          modalLectureTitleInput.value = modalSelectedVideoFile.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
        }
      }
    });

    modalDropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      modalDropZone.style.borderColor = "var(--primary)";
    });

    modalDropZone.addEventListener("dragleave", () => {
      modalDropZone.style.borderColor = "rgba(99, 102, 241, 0.35)";
    });

    modalDropZone.addEventListener("drop", (e) => {
      e.preventDefault();
      modalDropZone.style.borderColor = "rgba(99, 102, 241, 0.35)";
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        modalSelectedVideoFile = e.dataTransfer.files[0];
        const sizeMb = (modalSelectedVideoFile.size / (1024 * 1024)).toFixed(1);
        modalSelectedFileName.textContent = `Selected: ${modalSelectedVideoFile.name} (${sizeMb} MB) - Ready to process`;
        if (!modalLectureTitleInput.value) {
          modalLectureTitleInput.value = modalSelectedVideoFile.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
        }
      }
    });
  }

  // 1-Click modal presets
  document.querySelectorAll(".modal-preset").forEach(tag => {
    tag.addEventListener("click", () => {
      modalMediaUrlInput.value = tag.dataset.url;
      if (!modalLectureTitleInput.value) {
        modalLectureTitleInput.value = tag.textContent;
      }
    });
  });

  // Modal Video Form Submit - Fully Decoupled & Background Driven
  if (modalLectureUploadForm) {
    modalLectureUploadForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const courseId = modalUploadCourseId.value || currentCourseId;
      const title = modalLectureTitleInput.value.trim();

      if (!title) {
        alert("Please enter a lecture title.");
        return;
      }

      const activeCourse = coursesCache.find(c => c.id === courseId);
      const courseName = activeCourse ? activeCourse.title : "University Course";

      const formData = new FormData();
      formData.append("title", title);
      formData.append("course_id", courseId);
      formData.append("course_name", courseName);

      try {
        if (modalVideoMode === "file") {
          if (!modalSelectedVideoFile) {
            alert("Please select a video file to upload.");
            return;
          }

          modalBtnSubmitVideo.disabled = true;
          modalBtnSubmitVideo.textContent = "Uploading to Drive...";
          modalUploadFeedback.innerHTML = `<span style="color: var(--accent-cyan);">☁️ Starting direct upload to 5TB Drive Vault (0 MB Cloud Run load)...</span>`;

          // 1. Get Google Drive direct resumable upload URL
          const initRes = await fetch("/api/drive/init-upload", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              filename: modalSelectedVideoFile.name,
              mime_type: modalSelectedVideoFile.type || "video/mp4",
              file_size: modalSelectedVideoFile.size
            })
          });

          if (!initRes.ok) {
            const errData = await initRes.json().catch(() => ({}));
            throw new Error(errData.detail || "Could not initialize Google Drive direct upload session.");
          }

          const { upload_url } = await initRes.json();

          // 2. Stream video file DIRECTLY from browser to Google Drive (Bypasses Cloud Run 32MB limit!)
          const driveFile = await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open("PUT", upload_url, true);
            xhr.setRequestHeader("Content-Type", modalSelectedVideoFile.type || "video/mp4");

            xhr.upload.onprogress = (e) => {
              if (e.lengthComputable) {
                const pct = Math.round((e.loaded / e.total) * 100);
                modalUploadFeedback.innerHTML = `<span style="color: var(--accent-cyan);">☁️ Direct Upload to Drive Vault: <strong>${pct}%</strong></span>`;
                if (pct >= 100) {
                  modalUploadFeedback.innerHTML = `<span style="color: var(--accent-cyan);">☁️ Finalizing Google Drive Vault file: <strong>100%</strong> (saving...)</span>`;
                }
              }
            };

            xhr.onload = () => {
              if (xhr.status === 200 || xhr.status === 201) {
                try {
                  resolve(JSON.parse(xhr.responseText));
                } catch (ex) {
                  const m = xhr.responseText.match(/"id"\s*:\s*"([^"]+)"/);
                  if (m) resolve({ id: m[1] });
                  else resolve({ id: null, raw: xhr.responseText });
                }
              } else {
                reject(new Error(`Google Drive returned HTTP ${xhr.status}: ${xhr.responseText || xhr.statusText}`));
              }
            };

            xhr.onerror = () => reject(new Error("Network error during direct Drive upload. Please check connection."));
            xhr.send(modalSelectedVideoFile);
          });

          const driveFileId = driveFile.id;
          if (!driveFileId) {
            throw new Error("Google Drive did not return a valid file ID.");
          }

          modalUploadFeedback.innerHTML = `<span style="color: var(--accent-emerald);">✓ Saved to Google Drive Vault! Starting HLS packaging...</span>`;
          formData.append("media_url", `https://drive.google.com/file/d/${driveFileId}/view`);
        } else {
          const urlVal = modalMediaUrlInput.value.trim();
          if (!urlVal) {
            alert("Please select a video from Central Drive Vault or enter a video URL.");
            return;
          }
          formData.append("media_url", urlVal);
        }

        modalBtnSubmitVideo.disabled = true;
        modalBtnSubmitVideo.textContent = "Dispatching to Background Worker...";
        modalUploadFeedback.innerHTML = `<span style="color: var(--accent-cyan);">⚡ Dispatching to server background worker...</span>`;

        const res = await fetch("/api/process-video", {
          method: "POST",
          body: formData
        });

        if (!res.ok) {
          let errDetail = `Server error (${res.status})`;
          try {
            const raw = await res.text();
            try {
              const j = JSON.parse(raw);
              errDetail = j.detail || j.message || j.error || errDetail;
            } catch {
              const match = raw.match(/<title>(.*?)<\/title>/i);
              errDetail = match ? `${match[1].trim()} (HTTP ${res.status})` : raw.slice(0, 150).replace(/<[^>]*>/g, "").trim() || `HTTP ${res.status}`;
            }
          } catch {}
          throw new Error(errDetail);
        }

        const data = await res.json();
        const jobId = data.job_id;

        // Register in active jobs state & persist immediately
        activeVideoJobs[courseId] = {
          jobId: jobId,
          lessonId: data.lesson_id,
          title: title,
          stage: data.stage || "QUEUED",
          status: "IN_PROGRESS",
          progressPercent: data.progress_percent || 10,
          stageMessage: data.stage_message || "Ingestion job queued.",
          startedAt: Date.now()
        };
        saveStoredActiveJobs();

        // Immediately transform the "+ Upload Video" button into live progress indicator!
        updateCourseUploadButtons(courseId);

        // Start background polling
        startBackgroundPolling();

        modalUploadFeedback.innerHTML = `<span style="color: var(--accent-emerald); font-weight: 700;">⚡ Video dispatched! Safely running on server in background.</span>`;

        // Automatically minimize modal after 600ms so user is free to navigate or close browser
        setTimeout(() => {
          modalUploadVideo.style.display = "none";
          modalBtnSubmitVideo.disabled = false;
          modalBtnSubmitVideo.textContent = "Process & Ingest Lecture";
          if (typeof loadCourseLectures === "function") {
            loadCourseLectures(courseId);
          }
        }, 700);

      } catch (err) {
        modalUploadFeedback.innerHTML = `<span style="color: var(--accent-rose);">Error: ${err.message}</span>`;
        modalBtnSubmitVideo.disabled = false;
        modalBtnSubmitVideo.textContent = "Process & Ingest Lecture";
      }
    });
  }

  // ==========================================
  // 5. MODAL 2: UPLOAD NOTES & ASSIGNMENTS
  // ==========================================
  function openUploadMaterialModal(courseId, lectureId, lectureTitleText, defaultType = "notes") {
    const course = coursesCache.find(c => c.id === courseId);
    const courseTitle = course ? course.title : "Current Course";

    modalMatCourseId.value = courseId;
    modalMatTargetCourse.textContent = courseTitle;

    modalMatLectureId.value = lectureId || "";
    modalMatLectureTitle.value = lectureTitleText || "";

    if (lectureTitleText) {
      modalMatTargetLectureBadge.style.display = "inline-block";
      modalMatTargetLectureBadge.textContent = `🎬 Video: ${lectureTitleText}`;
      modalMatTitle.value = `${lectureTitleText} - ${defaultType === "assignment" ? "Assignment 1" : "Lecture Notes"}`;
    } else {
      modalMatTargetLectureBadge.style.display = "none";
      modalMatTitle.value = "";
    }

    modalMatType.value = defaultType;
    if (defaultType === "assignment") {
      modalAssignmentExtra.style.display = "grid";
    } else {
      modalAssignmentExtra.style.display = "none";
    }

    modalMatDesc.value = "";
    modalMatFile.value = "";
    modalMatFeedback.innerHTML = "";

    modalUploadMaterial.style.display = "flex";
  }

  if (btnCloseMatModal) btnCloseMatModal.addEventListener("click", () => modalUploadMaterial.style.display = "none");
  if (btnCancelModalMat) btnCancelModalMat.addEventListener("click", () => modalUploadMaterial.style.display = "none");

  if (modalMatType) {
    modalMatType.addEventListener("change", (e) => {
      if (e.target.value === "assignment") {
        modalAssignmentExtra.style.display = "grid";
      } else {
        modalAssignmentExtra.style.display = "none";
      }
    });
  }

  // Modal Material Form Submit
  if (modalMaterialUploadForm) {
    modalMaterialUploadForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const courseId = modalMatCourseId.value || currentCourseId;
      const type = modalMatType.value;
      const title = modalMatTitle.value.trim();
      const desc = modalMatDesc.value.trim();
      const file = modalMatFile.files[0];
      const lectureId = modalMatLectureId.value;
      const lectureTitleText = modalMatLectureTitle.value;

      if (!file) {
        alert("Please select a document or code file.");
        return;
      }

      let fullDesc = desc;
      const metaParts = [];
      if (lectureId) metaParts.push(`Lecture: ${lectureId}`);
      if (type === "assignment") {
        const due = modalMatDueDate.value;
        const pts = modalMatMaxPoints.value;
        if (due) metaParts.push(`Due: ${due}`);
        if (pts) metaParts.push(`Points: ${pts}`);
      }
      if (metaParts.length > 0) {
        fullDesc = `[${metaParts.join(" | ")}] ${desc}`;
      }

      const formData = new FormData();
      formData.append("course_id", courseId);
      formData.append("title", title);
      formData.append("file_type", type);
      formData.append("description", fullDesc);
      formData.append("file", file);

      modalBtnSubmitMat.disabled = true;
      modalBtnSubmitMat.textContent = "Uploading to Supabase Storage...";
      modalMatFeedback.innerHTML = `<span style="color: var(--accent-cyan);">Uploading to Supabase Storage bucket...</span>`;

      try {
        const res = await fetch("/api/resources/upload", {
          method: "POST",
          body: formData
        });

        if (!res.ok) {
          const err = await res.json();
          throw new Error(err.detail || "Upload failed");
        }

        modalMatFeedback.innerHTML = `<span style="color: var(--accent-emerald);">✓ Uploaded successfully!</span>`;

        setTimeout(async () => {
          modalUploadMaterial.style.display = "none";
          modalBtnSubmitMat.disabled = false;
          modalBtnSubmitMat.textContent = "Upload to Supabase Storage";
          await loadCourseResources(courseId);
          await loadCourseLectures(courseId);
        }, 1200);

      } catch (err) {
        modalMatFeedback.innerHTML = `<span style="color: var(--accent-rose);">Upload error: ${err.message}</span>`;
        modalBtnSubmitMat.disabled = false;
        modalBtnSubmitMat.textContent = "Upload to Supabase Storage";
      }
    });
  }

  // Legacy Lecture Studio / AI Chat code removed for clean streaming-only admin

  // ==========================================
  // 6. SYSTEM INFRASTRUCTURE STATUS MODAL
  // ==========================================
  async function loadInfrastructureStatus() {
    const hlsEl = document.getElementById("infra-hls-status");
    const r2El = document.getElementById("infra-r2-status");
    const supaEl = document.getElementById("infra-supa-status");
    const driveEl = document.getElementById("infra-drive-status");
    const folderInput = document.getElementById("set-drive-folder");
    try {
      const res = await fetch("/api/status");
      if (!res.ok) throw new Error("Failed");
      const st = await res.json();
      if (hlsEl) {
        hlsEl.textContent = st.hls_ffmpeg_available ? "Online (FFmpeg Ready)" : "Unavailable";
        hlsEl.style.color = st.hls_ffmpeg_available ? "#34d399" : "#fda4af";
      }
      if (r2El) {
        r2El.textContent = st.r2_configured ? "Connected" : "Disabled";
        r2El.style.color = st.r2_configured ? "#34d399" : "#fcd34d";
      }
      if (supaEl) {
        supaEl.textContent = st.supabase_configured ? "Connected" : "Local Mode";
        supaEl.style.color = st.supabase_configured ? "#34d399" : "#fcd34d";
      }
      if (driveEl) {
        driveEl.textContent = st.google_drive_configured ? "Connected" : "Not Configured";
        driveEl.style.color = st.google_drive_configured ? "#34d399" : "#fda4af";
      }
      if (folderInput && st.google_drive_folder_id) {
        folderInput.value = st.google_drive_folder_id;
      }
    } catch {
      [hlsEl, r2El, supaEl, driveEl].forEach(el => {
        if (el) {
          el.textContent = "Check Failed";
          el.style.color = "#fda4af";
        }
      });
    }
  }

  if (btnSettings) {
    btnSettings.addEventListener("click", () => {
      if (settingsModal) settingsModal.style.display = "flex";
      loadInfrastructureStatus();
    });
  }
  if (btnCloseSettings) {
    btnCloseSettings.addEventListener("click", () => { settingsModal.style.display = "none"; });
  }
  if (btnCancelSettings) {
    btnCancelSettings.addEventListener("click", () => { settingsModal.style.display = "none"; });
  }
  if (btnRefreshInfra) {
    btnRefreshInfra.addEventListener("click", loadInfrastructureStatus);
  }

  // ==========================================
  // 9. INITIAL BOOT
  // ==========================================
  async function init() {
    // Load courses, lessons, students and live sessions immediately in parallel
    loadCourses();
    loadAllLessons();
    loadStudents();
    if (typeof window.loadLiveSessions === "function") {
      window.loadLiveSessions();
    }

    try {
      const res = await fetch("/api/status");
      if (res.ok) {
        const status = await res.json();
        if (kpiTotalChunks) kpiTotalChunks.textContent = status.hls_ffmpeg_available ? "HLS Ready" : "Drive";
      }
    } catch (e) {
      console.warn("Backend status check failed:", e);
    }

    if (coursesCache.length > 0) {
      const defaultCourse = coursesCache.find(c => c.id === currentCourseId) || coursesCache[0];
      currentCourseId = defaultCourse.id;
    }
  }

  init();
});


// ============================================================
// STRICT ADMIN AUTHENTICATION & AI ASSIGNMENT STUDIO ENGINE
// ============================================================

const AUTHORIZED_ADMIN_EMAILS = [
  "amirshaikh320340@gmail.com",
  "amirshaikh@gmail.com"
];

function isAuthorizedAdminEmail(email) {
  if (!email) return false;
  return AUTHORIZED_ADMIN_EMAILS.includes(email.toLowerCase().trim());
}

let activeAttemptEmail = "amirshaikh320340@gmail.com";
const SUPABASE_PROJECT_URL = "https://jueoglgbseoxszygpjdb.supabase.co";
const SUPABASE_PUBLIC_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imp1ZW9nbGdic2VveHN6eWdwamRiIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE3ODUwMjYsImV4cCI6MjA5NzM2MTAyNn0.PmVKzsVVHYS384PahpfCHB-_DZLg4gTlQN1sVOYfa8w";

let supabaseClient = null;
if (window.supabase && typeof window.supabase.createClient === "function") {
  supabaseClient = window.supabase.createClient(SUPABASE_PROJECT_URL, SUPABASE_PUBLIC_KEY);
  supabaseClient.auth.onAuthStateChange((_event, session) => {
    window.__adminAccessToken = session?.access_token || "";
  });
}

// 1. Strict Gatekeeper Screen & Session Guard
async function checkStrictAdminAuth() {
  const overlay = document.getElementById("admin-gatekeeper-overlay");
  const userBadge = document.getElementById("admin-user-badge");
  const logoutBtn = document.getElementById("btn-admin-logout");

  if (!supabaseClient) {
    console.warn("Supabase client not loaded, checking local admin flag");
    const localSess = localStorage.getItem("climbup_admin_verified");
    if (localSess === "true") {
      if (overlay) overlay.style.display = "none";
      if (userBadge) userBadge.style.display = "inline-flex";
      if (logoutBtn) logoutBtn.style.display = "inline-flex";
      return true;
    }
    return false;
  }

  try {
    const { data: { session } } = await supabaseClient.auth.getSession();
    if (session?.access_token) {
      window.__adminAccessToken = session.access_token;
    }
    const verifiedLocal = localStorage.getItem("climbup_admin_verified");

    const sessEmail = session?.user?.email?.toLowerCase().trim();
    if (
      isAuthorizedAdminEmail(sessEmail) ||
      (verifiedLocal === "true")
    ) {
      if (overlay) overlay.style.display = "none";
      if (userBadge) userBadge.style.display = "inline-flex";
      if (logoutBtn) logoutBtn.style.display = "inline-flex";
      if (typeof window.loadUsersDirectory === "function") {
        window.loadUsersDirectory();
      }
      return true;
    }
  } catch (err) {
    console.error("Auth check error:", err);
  }

  // Lock Studio if not authenticated
  if (overlay) overlay.style.display = "flex";
  if (userBadge) userBadge.style.display = "none";
  if (logoutBtn) logoutBtn.style.display = "none";
  return false;
}

// 2. Setup Gatekeeper Form Listeners
function setupGatekeeperListeners() {
  const emailForm = document.getElementById("gatekeeper-email-form");
  const otpForm = document.getElementById("gatekeeper-otp-form");
  const emailInput = document.getElementById("gatekeeper-email-input");
  const alertBox = document.getElementById("gatekeeper-alert");
  const sendBtn = document.getElementById("btn-send-admin-otp");
  const verifyBtn = document.getElementById("btn-verify-admin-otp");
  const backBtn = document.getElementById("btn-gatekeeper-back");
  const logoutBtn = document.getElementById("btn-admin-logout");
  const otpBoxes = document.querySelectorAll(".otp-digit-box");

  function showAlert(msg, isSuccess = false) {
    if (!alertBox) return;
    alertBox.textContent = msg;
    alertBox.className = `gatekeeper-alert ${isSuccess ? "success" : "error"}`;
    alertBox.style.display = "block";
  }

  // OTP auto-advance & Paste Handler
  otpBoxes.forEach((box, idx) => {
    box.addEventListener("paste", (e) => {
      e.preventDefault();
      const pasteData = (e.clipboardData || window.clipboardData).getData("text").replace(/\D/g, "").slice(0, otpBoxes.length);
      if (!pasteData) return;
      pasteData.split("").forEach((char, i) => {
        if (otpBoxes[i]) otpBoxes[i].value = char;
      });
      const nextIdx = Math.min(pasteData.length, otpBoxes.length - 1);
      if (otpBoxes[nextIdx]) otpBoxes[nextIdx].focus();
    });

    box.addEventListener("input", (e) => {
      const val = e.target.value.replace(/\D/g, "");
      e.target.value = val;
      if (val && idx < otpBoxes.length - 1) {
        otpBoxes[idx + 1].focus();
      }
    });

    box.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !e.target.value && idx > 0) {
        otpBoxes[idx - 1].focus();
      }
    });
  });

  // Step 1: Send OTP
  if (emailForm) {
    emailForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      alertBox.style.display = "none";

      const cleanEmail = (emailInput?.value || "").trim().toLowerCase();
      if (!isAuthorizedAdminEmail(cleanEmail)) {
        showAlert(`Access Denied: Portal is strictly restricted to amirshaikh320340@gmail.com.`);
        return;
      }

      activeAttemptEmail = cleanEmail;

      if (sendBtn) {
        sendBtn.disabled = true;
        sendBtn.textContent = "Sending Secure OTP...";
      }

      try {
        if (!supabaseClient) throw new Error("Supabase client not initialized.");

        const { error } = await supabaseClient.auth.signInWithOtp({
          email: activeAttemptEmail,
          options: { shouldCreateUser: true }
        });

        if (error) throw error;

        showAlert(`Secure 8-digit OTP code sent to ${activeAttemptEmail}. Please check your inbox.`, true);
        if (emailForm) emailForm.style.display = "none";
        if (otpForm) otpForm.style.display = "block";
        if (otpBoxes[0]) otpBoxes[0].focus();
      } catch (err) {
        console.error("OTP send error:", err);
        showAlert(err.message || "Failed to send OTP code. Please check SMTP configuration.");
      } finally {
        if (sendBtn) {
          sendBtn.disabled = false;
          sendBtn.textContent = "Request Secure OTP Code";
        }
      }
    });
  }

  // Step 2: Verify OTP
  if (otpForm) {
    otpForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      alertBox.style.display = "none";

      let otpCode = "";
      otpBoxes.forEach(b => { otpCode += b.value.trim(); });

      if (otpCode.length < 6 || otpCode.length > 8) {
        showAlert("Please enter the complete 8-digit OTP code.");
        return;
      }

      if (verifyBtn) {
        verifyBtn.disabled = true;
        verifyBtn.textContent = "Verifying Code...";
      }

      try {
        if (!supabaseClient) throw new Error("Supabase client not initialized.");

        const { data, error } = await supabaseClient.auth.verifyOtp({
          email: activeAttemptEmail,
          token: otpCode,
          type: "email"
        });

        if (error) throw error;

        if (!data.user || !isAuthorizedAdminEmail(data.user.email)) {
          await supabaseClient.auth.signOut();
          throw new Error("Unauthorized identity. Verification rejected.");
        }

        localStorage.setItem("climbup_admin_verified", "true");
        showAlert("Verification successful! Unlocking studio...", true);

        setTimeout(() => {
          checkStrictAdminAuth();
        }, 600);
      } catch (err) {
        console.error("OTP verify error:", err);
        showAlert(err.message || "Invalid or expired OTP. Please try again.");
      } finally {
        if (verifyBtn) {
          verifyBtn.disabled = false;
          verifyBtn.textContent = "Verify OTP & Unlock Studio";
        }
      }
    });
  }

  if (backBtn) {
    backBtn.addEventListener("click", () => {
      if (otpForm) otpForm.style.display = "none";
      if (emailForm) emailForm.style.display = "block";
      alertBox.style.display = "none";
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener("click", async () => {
      if (confirm("Lock Administrator Studio and logout?")) {
        try {
          if (supabaseClient) await supabaseClient.auth.signOut();
        } catch (e) {}
        localStorage.removeItem("climbup_admin_verified");
        location.reload();
      }
    });
  }
}

function escapeHtml(str) {
  if (!str) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

// ========================================================
// GOOGLE MEET LIVE SESSIONS & INVITE GATEKEEPER MANAGER
// ========================================================
function setupLiveClassesManager() {
  const tabBtnLiveClasses = document.getElementById("tab-btn-live-classes");
  const tabLiveCount = document.getElementById("tab-live-count");
  const btnShowScheduleLive = document.getElementById("btn-show-schedule-live");
  const scheduleLiveModal = document.getElementById("schedule-live-modal");
  const btnCloseScheduleLive = document.getElementById("btn-close-schedule-live");
  const btnCancelScheduleLive = document.getElementById("btn-cancel-schedule-live");
  const scheduleLiveForm = document.getElementById("schedule-live-form");
  const liveCourseSelect = document.getElementById("live-course-select");
  const enrolledPreviewBox = document.getElementById("enrolled-students-preview-box");
  const liveEnrolledCount = document.getElementById("live-enrolled-count");
  const btnCopyEnrolledEmails = document.getElementById("btn-copy-enrolled-emails");
  const scheduleLiveFeedback = document.getElementById("schedule-live-feedback");
  const liveSessionsTableBody = document.getElementById("live-sessions-table-body");
  const btnRefreshLiveSessions = document.getElementById("btn-refresh-live-sessions");

  let currentEnrolledEmailsString = "";

  function toLocalDatetimeValue(dateObj) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
  }

  function showInlineModalStatus(msg, isError = false) {
    if (!scheduleLiveFeedback) return;
    scheduleLiveFeedback.style.display = "inline-block";
    scheduleLiveFeedback.style.color = isError ? "#fda4af" : "#6ee7b7";
    scheduleLiveFeedback.textContent = msg;
  }

  if (tabBtnLiveClasses) {
    tabBtnLiveClasses.addEventListener("click", () => {
      const viewPanels = document.querySelectorAll(".view-panel");
      viewPanels.forEach(p => p.classList.remove("active"));
      const p = document.getElementById("view-live-classes");
      if (p) p.classList.add("active");

      document.querySelectorAll(".nav-tab").forEach(t => t.classList.remove("active"));
      tabBtnLiveClasses.classList.add("active");
      loadLiveSessions();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  }

  if (btnShowScheduleLive) {
    btnShowScheduleLive.addEventListener("click", () => {
      populateCourseSelect();
      if (scheduleLiveModal) {
        scheduleLiveModal.style.display = "flex";
        document.body.style.overflow = "hidden";
      }
      const helperNote = document.getElementById("live-meet-helper-note");
      if (helperNote) helperNote.style.display = "none";
      const startNowCheckbox = document.getElementById("live-start-immediately");
      if (startNowCheckbox) startNowCheckbox.checked = false;
      document.querySelectorAll("#live-time-presets .live-preset-btn").forEach(b => b.classList.remove("active"));

      const dtInput = document.getElementById("live-datetime-input");
      if (dtInput) {
        const nextHour = new Date();
        nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
        dtInput.value = toLocalDatetimeValue(nextHour);
      }
    });
  }

  // Quick Time Presets
  document.querySelectorAll("#live-time-presets .live-preset-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#live-time-presets .live-preset-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      const preset = btn.dataset.preset;
      const dtInput = document.getElementById("live-datetime-input");
      const startNowCheckbox = document.getElementById("live-start-immediately");
      const target = new Date();
      if (preset === "now") {
        if (startNowCheckbox) startNowCheckbox.checked = true;
      } else {
        if (startNowCheckbox) startNowCheckbox.checked = false;
        if (preset === "15m") {
          target.setMinutes(target.getMinutes() + 15);
        } else if (preset === "1h") {
          target.setHours(target.getHours() + 1);
        } else if (preset === "evening") {
          target.setHours(19, 0, 0, 0);
          if (target < new Date()) target.setDate(target.getDate() + 1);
        } else if (preset === "tomorrow") {
          target.setDate(target.getDate() + 1);
          target.setHours(10, 0, 0, 0);
        }
      }
      if (dtInput) dtInput.value = toLocalDatetimeValue(target);
    });
  });

  function hideModal() {
    if (scheduleLiveModal) scheduleLiveModal.style.display = "none";
    document.body.style.overflow = "";
    if (scheduleLiveFeedback) scheduleLiveFeedback.style.display = "none";
  }

  if (btnCloseScheduleLive) btnCloseScheduleLive.addEventListener("click", hideModal);
  if (btnCancelScheduleLive) btnCancelScheduleLive.addEventListener("click", hideModal);

  async function populateCourseSelect() {
    if (!liveCourseSelect) return;
    liveCourseSelect.innerHTML = '<option value="">Select a Course...</option>';
    try {
      const res = await fetch("/api/courses");
      if (res.ok) {
        const courses = await res.json();
        if (Array.isArray(courses)) {
          coursesCache = courses;
          courses.forEach(c => {
            const opt = document.createElement("option");
            opt.value = c.id;
            opt.textContent = c.title || "Untitled Course";
            liveCourseSelect.appendChild(opt);
          });
        }
      }
    } catch (e) {
      console.warn("Could not fetch courses list:", e);
    }
  }

  if (liveCourseSelect) {
    liveCourseSelect.addEventListener("change", async () => {
      const cid = liveCourseSelect.value;
      if (!cid) {
        if (enrolledPreviewBox) enrolledPreviewBox.style.display = "none";
        currentEnrolledEmailsString = "";
        return;
      }
      try {
        const res = await fetch(`/api/live/courses/${encodeURIComponent(cid)}/enrolled-emails`);
        if (res.ok) {
          const data = await res.json();
          currentEnrolledEmailsString = data.invite_string || "";
          if (liveEnrolledCount) liveEnrolledCount.textContent = data.count || 0;
          if (enrolledPreviewBox) enrolledPreviewBox.style.display = "inline-flex";
        }
      } catch (e) {
        console.warn("Could not fetch course enrolled emails:", e);
      }
    });
  }

  if (btnCopyEnrolledEmails) {
    btnCopyEnrolledEmails.addEventListener("click", () => {
      if (!currentEnrolledEmailsString) {
        showInlineModalStatus("No enrolled students in this course yet.", true);
        return;
      }
      navigator.clipboard.writeText(currentEnrolledEmailsString).then(() => {
        const prevText = btnCopyEnrolledEmails.textContent;
        btnCopyEnrolledEmails.textContent = "✓ Copied";
        setTimeout(() => { btnCopyEnrolledEmails.textContent = prevText; }, 2000);
      });
    });
  }

  const btnInstantMeet = document.getElementById("btn-instant-meet");
  if (btnInstantMeet) {
    btnInstantMeet.addEventListener("click", () => {
      if (currentEnrolledEmailsString) {
        navigator.clipboard.writeText(currentEnrolledEmailsString).catch(() => {});
      }
      window.open("https://meet.google.com/new", "_blank", "noopener");
      const helperNote = document.getElementById("live-meet-helper-note");
      if (helperNote) {
        helperNote.style.display = "block";
        helperNote.textContent = currentEnrolledEmailsString
          ? "Meet opened & student emails copied. Add guests + set Meet Host Controls -> Access to 'Trusted' so uninvited link-sharers cannot connect."
          : "Meet opened in new tab. Set Meet Host Controls -> Access to 'Trusted' so only invited/enrolled students can join.";
      }
      document.getElementById("live-meet-url-input")?.focus();
    });
  }

  const btnAutoCalendarMeet = document.getElementById("btn-auto-calendar-meet");
  if (btnAutoCalendarMeet) {
    btnAutoCalendarMeet.addEventListener("click", async () => {
      const courseId = liveCourseSelect?.value;
      if (!courseId) {
        showInlineModalStatus("Select a course first to include enrolled students.", true);
        liveCourseSelect?.focus();
        return;
      }
      const title = document.getElementById("live-title-input")?.value?.trim() || "ClimbUP Live Lecture";
      const scheduledAt = document.getElementById("live-datetime-input")?.value;
      const description = document.getElementById("live-desc-input")?.value?.trim() || "";

      const origText = btnAutoCalendarMeet.innerHTML;
      btnAutoCalendarMeet.disabled = true;
      btnAutoCalendarMeet.innerHTML = "⏳ Opening...";

      try {
        const res = await fetch("/api/live/generate-calendar-link", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            course_id: courseId,
            title: title,
            description: description,
            scheduled_at: scheduledAt ? new Date(scheduledAt).toISOString() : null
          })
        });
        const data = await res.json();
        if (res.ok && data.calendar_url) {
          if (data.invite_string) {
            navigator.clipboard.writeText(data.invite_string).catch(() => {});
          }
          window.open(data.calendar_url, "_blank", "noopener");
          const helperNote = document.getElementById("live-meet-helper-note");
          if (helperNote) {
            helperNote.style.display = "block";
            helperNote.textContent = `Google Calendar opened with ${data.enrolled_count || 0} enrolled guest(s). Save event (set Meet Host Controls -> 'Trusted' to block uninvited link-sharers), then paste the Meet URL above.`;
          }
          document.getElementById("live-meet-url-input")?.focus();
        } else {
          showInlineModalStatus(data.detail || "Could not open Calendar.", true);
        }
      } catch (err) {
        showInlineModalStatus("Error: " + err.message, true);
      } finally {
        btnAutoCalendarMeet.disabled = false;
        btnAutoCalendarMeet.innerHTML = origText;
      }
    });
  }

  if (scheduleLiveForm) {
    scheduleLiveForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const courseId = liveCourseSelect.value;
      const title = document.getElementById("live-title-input")?.value?.trim();
      const scheduledAt = document.getElementById("live-datetime-input")?.value;
      const meetUrl = document.getElementById("live-meet-url-input")?.value?.trim();
      const hostName = document.getElementById("live-host-name-input")?.value?.trim() || "Faculty";
      const description = document.getElementById("live-desc-input")?.value?.trim() || "";
      const startNow = Boolean(document.getElementById("live-start-immediately")?.checked);

      if (!courseId || !title || !scheduledAt || !meetUrl) {
        showInlineModalStatus("Please fill in course, topic, time, and Google Meet link.", true);
        return;
      }

      const submitBtn = document.getElementById("btn-submit-schedule-live");
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Publishing...";
      }

      try {
        const res = await fetch("/api/live/schedule", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            course_id: courseId,
            title: title,
            description: description,
            scheduled_at: new Date(scheduledAt).toISOString(),
            meet_url: meetUrl,
            host_name: hostName,
            status: startNow ? "live" : "scheduled"
          })
        });
        const data = await res.json();
        if (res.ok) {
          showInlineModalStatus(`✓ Published (${data.enrolled_count || 0} enrolled students notified in classroom)`);
          setTimeout(() => {
            hideModal();
            scheduleLiveForm.reset();
            loadLiveSessions();
          }, 700);
        } else {
          showInlineModalStatus(data.detail || "Failed to schedule live class.", true);
        }
      } catch (err) {
        showInlineModalStatus("Error scheduling class: " + err.message, true);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Publish Live Class";
        }
      }
    });
  }

  if (btnRefreshLiveSessions) {
    btnRefreshLiveSessions.addEventListener("click", loadLiveSessions);
  }

  async function loadLiveSessions() {
    if (!liveSessionsTableBody) return;
    liveSessionsTableBody.innerHTML = `
      <tr>
        <td colspan="6" style="text-align: center; padding: 36px; color: var(--text-muted);">
          Fetching live sessions...
        </td>
      </tr>
    `;

    try {
      const res = await fetch("/api/live/admin/sessions");
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      const sessions = data.sessions || [];

      const activeCount = sessions.filter(s => s.status === "live" || s.status === "scheduled").length;
      if (tabLiveCount) tabLiveCount.textContent = activeCount;

      if (sessions.length === 0) {
        liveSessionsTableBody.innerHTML = `
          <tr>
            <td colspan="6" style="text-align: center; padding: 48px; color: var(--text-muted);">
              <div style="font-size: 32px; margin-bottom: 8px;">📅</div>
              <div style="font-weight: 600; color: #fff; margin-bottom: 4px;">No Live Sessions Scheduled</div>
              <p style="font-size: 13px; margin: 0 0 16px 0;">Schedule your first Google Meet live class with invite-only security.</p>
              <button class="btn btn-sm btn-primary" onclick="document.getElementById('btn-show-schedule-live').click()">
                + Schedule Live Lecture
              </button>
            </td>
          </tr>
        `;
        return;
      }

      let rowsHtml = "";
      sessions.forEach(s => {
        const isLive = s.status === "live";
        const isScheduled = s.status === "scheduled";
        const isCompleted = s.status === "completed";

        let statusBadge = "";
        if (isLive) {
          statusBadge = `<span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 9999px; background: rgba(239, 68, 68, 0.2); color: #f87171; font-weight: 700; font-size: 11px; border: 1px solid rgba(239, 68, 68, 0.4);">
            <span style="width: 7px; height: 7px; border-radius: 50%; background: #ef4444; box-shadow: 0 0 8px #ef4444;"></span>
            LIVE NOW
          </span>`;
        } else if (isScheduled) {
          statusBadge = `<span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 9999px; background: rgba(59, 130, 246, 0.15); color: #60a5fa; font-weight: 600; font-size: 11px; border: 1px solid rgba(59, 130, 246, 0.3);">
            🕒 Scheduled
          </span>`;
        } else if (isCompleted) {
          statusBadge = `<span style="display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 9999px; background: rgba(16, 185, 129, 0.15); color: #34d399; font-weight: 600; font-size: 11px; border: 1px solid rgba(16, 185, 129, 0.3);">
            ✓ Completed
          </span>`;
        } else {
          statusBadge = `<span style="padding: 4px 10px; border-radius: 9999px; background: rgba(148, 163, 184, 0.15); color: #94a3b8; font-size: 11px;">${s.status}</span>`;
        }

        const dateStr = s.scheduled_at ? new Date(s.scheduled_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "-";
        const matchedCourse = (coursesCache || []).find(c => c.id === s.course_id);
        const courseLabel = matchedCourse ? matchedCourse.title : s.course_id;

        rowsHtml += `
          <tr style="border-bottom: 1px solid rgba(255, 255, 255, 0.05);">
            <td style="padding: 14px 16px;">${statusBadge}</td>
            <td style="padding: 14px 16px;">
              <div style="font-weight: 600; color: #fff; font-size: 14px;">${escapeHtml(s.title || "Live Lecture")}</div>
              ${s.description ? `<div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${escapeHtml(s.description)}</div>` : ""}
            </td>
            <td style="padding: 14px 16px;">
              <span style="font-size: 12.5px; font-weight: 600; color: #c7d2fe; background: rgba(99, 102, 241, 0.14); padding: 3px 10px; border-radius: 999px; border: 1px solid rgba(99, 102, 241, 0.28);">
                ${escapeHtml(courseLabel)}
              </span>
            </td>
            <td style="padding: 14px 16px; font-size: 13px; color: #cbd5e1;">${dateStr}</td>
            <td style="padding: 14px 16px; font-size: 13px; color: #cbd5e1;">${escapeHtml(s.host_name || "Faculty")}</td>
            <td style="padding: 14px 16px; text-align: right;">
              <div style="display: inline-flex; gap: 6px; align-items: center;">
                ${isScheduled ? `
                  <button class="btn btn-xs btn-primary" onclick="window.updateLiveSessionState('${s.id}', 'live')" style="background: #ef4444; border-color: #dc2626;" title="Start Lecture Now">
                    🔴 Go Live
                  </button>
                ` : ""}
                ${isLive ? `
                  <button class="btn btn-xs btn-secondary" onclick="window.updateLiveSessionState('${s.id}', 'completed')" style="background: #059669; color: #fff;" title="End Class">
                    ⏹️ End Class
                  </button>
                ` : ""}
                ${s.meet_url ? `
                  <a href="${s.meet_url}" target="_blank" class="btn btn-xs btn-outline" style="color: #60a5fa; border-color: #3b82f6; text-decoration: none;" title="Open Google Meet">
                    🎥 Join
                  </a>
                ` : ""}
                <button class="btn btn-xs btn-outline" onclick="window.copyCourseInvites('${s.course_id}')" style="color: #38bdf8; border-color: #0284c7;" title="Copy enrolled student emails">
                  📋 Invites
                </button>
                <button class="btn btn-xs btn-danger" onclick="window.deleteLiveSessionEntry('${s.id}')" title="Delete">
                  🗑️
                </button>
              </div>
            </td>
          </tr>
        `;
      });

      liveSessionsTableBody.innerHTML = rowsHtml;
    } catch (e) {
      console.error("Error loading live sessions:", e);
      liveSessionsTableBody.innerHTML = `
        <tr>
          <td colspan="6" style="text-align: center; padding: 24px; color: #f87171;">
            <div style="margin-bottom: 10px;">Failed to load live sessions. Please check server connection.</div>
            <button class="btn btn-xs btn-primary" onclick="window.refreshLiveClasses()" style="padding: 6px 14px; font-weight: 600;">🔄 Click to Retry</button>
          </td>
        </tr>
      `;
    }
  }

  window.refreshLiveClasses = loadLiveSessions;
  window.addEventListener("focus", () => {
    const p = document.getElementById("view-live-classes");
    if (p && p.classList.contains("active")) {
      loadLiveSessions();
    }
  });

  window.updateLiveSessionState = async (sessionId, newStatus) => {
    try {
      const res = await fetch(`/api/live/sessions/${sessionId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus })
      });
      if (res.ok) {
        loadLiveSessions();
      } else {
        alert("Failed to update status.");
      }
    } catch (e) {
      alert("Error: " + e.message);
    }
  };

  window.deleteLiveSessionEntry = async (sessionId) => {
    if (!confirm("Are you sure you want to delete this live session?")) return;
    try {
      const res = await fetch(`/api/live/sessions/${sessionId}`, { method: "DELETE" });
      if (res.ok) {
        loadLiveSessions();
      } else {
        alert("Failed to delete session.");
      }
    } catch (e) {
      alert("Error: " + e.message);
    }
  };

  window.copyCourseInvites = async (courseId) => {
    try {
      const res = await fetch(`/api/live/courses/${encodeURIComponent(courseId)}/enrolled-emails`);
      if (res.ok) {
        const data = await res.json();
        if (!data.invite_string) {
          alert("No enrolled students found for this course yet.");
          return;
        }
        await navigator.clipboard.writeText(data.invite_string);
        alert(`📋 Copied ${data.count} enrolled student email(s) to clipboard!\n\nPaste them directly into your Google Calendar / Meet event guest box.`);
      }
    } catch (e) {
      alert("Error fetching invites: " + e.message);
    }
  };

  window.loadLiveSessions = loadLiveSessions;
  loadLiveSessions();
}

// Auto-run Gatekeeper, Studio, Submissions, MCQs & Live Classes on DOM ready
document.addEventListener("DOMContentLoaded", () => {
  checkStrictAdminAuth();
  setupGatekeeperListeners();
  setupLiveClassesManager();
});


