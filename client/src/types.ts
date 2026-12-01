export interface ToastMessage {
  id: string;
  status: "success" | "error";
  message: string;
}
