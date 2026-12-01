export interface StagedItem {
  id: string;
  sessionId: string;
  fileName: string;
  filePath: string;
  isAnimated: number;
  fileSize: number;
  suggestedTag: string;
}

export interface ToastMessage {
  id: string;
  status: "success" | "error";
  message: string;
}
