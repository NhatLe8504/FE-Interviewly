import { Suspense } from "react";
import { Lora } from "next/font/google";
import CvSetupClient from "./CvSetupClient";

const cvEditorialFont = Lora({
  subsets: ["vietnamese", "latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-cv-editorial",
  display: "swap",
});

export const metadata = {
  title: "Chuẩn bị CV theo JD | Interviewly",
  description: "Trả lời câu hỏi theo tin tuyển dụng và chọn mẫu CV trước khi AI biên tập hồ sơ.",
};

export default function CvSetupPage() {
  return (
    <div className={cvEditorialFont.variable}>
      <Suspense fallback={<div role="status" className="p-12 text-center">Đang mở trang chuẩn bị CV…</div>}>
        <CvSetupClient />
      </Suspense>
    </div>
  );
}
