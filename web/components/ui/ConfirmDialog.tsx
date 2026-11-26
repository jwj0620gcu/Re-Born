"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { OUTLINE_BTN, STEP_BTN } from "./outlineButton";

/**
 * 서비스 공용 확인 창 — 브라우저 기본 창(window.confirm) 대신 쓴다.
 * <dialog>의 showModal을 써서 바깥을 누를 수 없고(뒤 화면은 어둡게), 포커스가 창 안에 갇히며, Esc로 닫힌다(= 취소).
 * 화면 위쪽(위에서 10%)에 뜬다.
 * 취소가 왼쪽, 진행이 오른쪽(파란 버튼) — 하단 "이전 단계 / 다음 단계"와 같은 순서.
 */
export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel = "확인",
  cancelLabel = "취소",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  /** 제목 아래 설명 */
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-dialog-title"
      // Esc로 닫으면 취소로 친다 (브라우저가 창은 이미 닫는다)
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      // 창 바깥(어두운 배경)을 누르면 취소 — dialog 자신이 눌린 경우가 배경이다
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
      className="confirm-dialog mx-auto mb-auto mt-[10vh] w-[min(92vw,26rem)] rounded-3xl border-0 bg-white p-0 text-left text-[#191f28] shadow-[0_24px_60px_-12px_rgb(15_27_61/0.35)] backdrop:bg-[#0f1b3d]/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="px-6 pb-5 pt-7">
        <h2 id="confirm-dialog-title" className="text-[1.15rem] font-semibold leading-snug tracking-[-0.02em] [word-break:keep-all]">
          {title}
        </h2>
        {children && <div className="mt-2 text-[0.93rem] leading-relaxed text-gray-600 [word-break:keep-all]">{children}</div>}
        <div className="mt-6 flex gap-2.5">
          <button type="button" onClick={onCancel} className={`${STEP_BTN} flex-1`}>
            {cancelLabel}
          </button>
          {/* 창이 열리면 진행 버튼이 아니라 취소에 포커스가 가도록 취소를 먼저 둔다(실수로 Enter를 눌러도 안전) */}
          <button type="button" onClick={onConfirm} className={`${OUTLINE_BTN} flex-1`}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}
