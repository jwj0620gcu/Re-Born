export interface FilePillProps {
  name: string;
  status?: string;
  onRemove: () => void;
}

/** 첨부된 파일 하나. 비식별 처리 전 상태를 표시한다. */
export default function FilePill({ name, status = "비식별 대기", onRemove }: FilePillProps) {
  return (
    <li className="inline-flex max-w-full items-center gap-2 rounded-full border border-gray-200 bg-white py-[0.3rem] pl-[0.8rem] pr-[0.4rem] text-[0.82rem] text-gray-700">
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">{name}</span>
      <em className="flex-none rounded-full bg-brand-yellow/35 px-2 py-[0.05rem] text-[0.72rem] not-italic text-[#4b4a48]">
        {status}
      </em>
      <button
        type="button"
        aria-label="제거"
        onClick={onRemove}
        className="flex-none cursor-pointer border-0 bg-transparent px-[0.2rem] text-base leading-none text-gray-400 hover:text-gray-700"
      >
        ×
      </button>
    </li>
  );
}
