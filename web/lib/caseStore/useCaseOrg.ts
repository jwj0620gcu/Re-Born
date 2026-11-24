"use client";

import { useEffect, useState } from "react";
import { fetchAccess } from "@/lib/access/client";
import { ACCESS_ENABLED } from "@/lib/access/config";
import type { AccessOrg } from "@/lib/access/codes";

/** 지금 들어온 기관. 접근 제어가 꺼져 있거나 기관 구성원이 아니면(운영자 포함) null — 그때는 저장하지 않는다 */
export function useCaseOrg(): AccessOrg | null {
  const [org, setOrg] = useState<AccessOrg | null>(null);
  useEffect(() => {
    if (!ACCESS_ENABLED) return;
    let alive = true;
    fetchAccess()
      .then((access) => {
        if (alive) setOrg(access.org);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return org;
}
