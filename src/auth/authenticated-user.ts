import { Request } from 'express';

export interface AuthenticatedUser {
  id: string | number;
  username: string;
  stateCode: string;
  role?: string;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}
