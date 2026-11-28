import { api } from './apiClient';

/** The ZATCA environment this server reports to; null when it is not set up. */
export type ZatcaEnvironment = 'developer-portal' | 'simulation' | 'core';

/** A branch and its EGS unit (unit fields are null before onboarding). */
export interface ZatcaUnit {
  branchId: string;
  nameAr: string;
  nameEn: string;
  environment: ZatcaEnvironment | 'test' | null;
  status: 'active' | 'suspended' | 'retired' | null;
  invoiceTypes: '0100' | '1100' | null;
  lastIcv: number | null;
  activatedAtUtc: string | null;
  certificateNotAfter: string | null;
  pending: number;
  rejected: number;
  lastSignedAtUtc: string | null;
}

export interface ZatcaProblem {
  code: string;
  messageEn: string;
  messageAr: string;
}

export interface ZatcaReadiness {
  environment: ZatcaEnvironment | null;
  ready: boolean;
  problems: ZatcaProblem[];
}

export interface ZatcaStep {
  step: string;
  outcome: 'response' | 'timeout' | 'network';
  status: number | null;
  /* ZATCA's reasons, when it refuses: strings or { code, message }. */
  errors?: (string | { code?: string; message?: string })[] | null;
  message?: string;
  code?: string;
  validationResults?: {
    status?: string;
    errorMessages?: { code?: string; message?: string }[];
    warningMessages?: { code?: string; message?: string }[];
  };
}

export interface ZatcaOnboardingResult {
  attemptId: string;
  state: 'active' | 'otp_rejected' | 'samples_failed' | 'failed' | 'fate_unknown' | string;
  errorCode: string | null;
  message: string | null;
  steps: ZatcaStep[];
}

export const zatcaService = {
  units() {
    return api.get<{ signingAvailable: boolean; units: ZatcaUnit[] }>('/api/zatca/units');
  },

  readiness(branchId?: string) {
    return api.get<ZatcaReadiness>(
      branchId ? `/api/zatca/readiness?branchId=${encodeURIComponent(branchId)}` : '/api/zatca/readiness',
    );
  },

  /** Runs every step with ZATCA; takes several seconds. */
  onboard(branchId: string, otp: string, invoiceTypes: '0100' | '1100') {
    return api.post<ZatcaOnboardingResult>('/api/zatca/onboarding', { branchId, otp, invoiceTypes });
  },

  renew(branchId: string, otp: string) {
    return api.post<ZatcaOnboardingResult>('/api/zatca/renewal', { branchId, otp });
  },

  /** Stops signing at the branch; returns how many of its documents ZATCA has not yet accepted. */
  offboard(branchId: string) {
    return api.post<{ branchId: string; status: 'retired'; unreported: number }>('/api/zatca/offboarding', { branchId });
  },
};
