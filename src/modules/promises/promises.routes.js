import { Router } from "express";
import multer from "multer";
import { protect, requireRoles } from "../../middlewares/auth.middleware.js";
import {
  assignPromise,
  assignTeamRole,
  bootstrapPromiseAdmin,
  createClient,
  createPromise,
  getPromise,
  getPromiseTaskScreenshot,
  listClients,
  listPromiseNotifications,
  listPromiseTasks,
  listPromises,
  listTeamMembers,
  markPromiseNotificationRead,
  reviewPromiseTask,
  submitPromiseTask,
  updateClient,
} from "./promises.controller.js";

const router = Router();
const screenshotUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, callback) => {
    if (["image/png", "image/jpeg"].includes(file.mimetype)) {
      return callback(null, true);
    }
    return callback(new Error("Screenshot must be a PNG or JPEG image"));
  },
});
const handleScreenshotUpload = (req, res, next) =>
  screenshotUpload.single("screenshot")(req, res, (error) => {
    if (error) {
      const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
      return res.status(status).json({ success: false, message: error.message });
    }
    return next();
  });

router.use(protect);
router.post("/bootstrap-admin", bootstrapPromiseAdmin);
router.get("/team", requireRoles("admin", "trainer"), listTeamMembers);
router.post("/team/assign", requireRoles("admin"), assignTeamRole);
router.get("/clients", requireRoles("admin", "trainer"), listClients);
router.post("/clients", requireRoles("admin"), createClient);
router.patch("/clients/:clientId", requireRoles("admin"), updateClient);
router.get("/notifications", listPromiseNotifications);
router.patch(
  "/notifications/:notificationId/read",
  markPromiseNotificationRead,
);
router.get("/tasks", requireRoles("admin", "trainer", "employee"), listPromiseTasks);
router.get(
  "/tasks/:taskId/screenshot",
  requireRoles("admin", "trainer", "employee"),
  getPromiseTaskScreenshot,
);
router.patch(
  "/tasks/:taskId/review",
  requireRoles("admin", "trainer"),
  reviewPromiseTask,
);
router.get("/", requireRoles("admin", "trainer", "employee"), listPromises);
router.post("/", requireRoles("admin"), createPromise);
router.patch(
  "/:promiseId/assign",
  requireRoles("admin", "trainer"),
  assignPromise,
);
router.post(
  "/:promiseId/tasks",
  requireRoles("employee"),
  handleScreenshotUpload,
  submitPromiseTask,
);
router.get(
  "/:promiseId",
  requireRoles("admin", "trainer", "employee"),
  getPromise,
);

export default router;
