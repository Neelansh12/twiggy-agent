import type { Request, Response } from 'express';
import { AppError } from '../../utils/errors.js';
import { EvalTokenSchema, LoginSchema, SignupSchema } from './auth.schemas.js';
import type { AuthService } from './auth.service.js';

export class AuthController {
  constructor(private readonly authService: AuthService) {}

  signup = async (req: Request, res: Response): Promise<void> => {
    const input = SignupSchema.parse(req.body);
    const result = await this.authService.signup(input);
    res.status(201).json(result);
  };

  login = async (req: Request, res: Response): Promise<void> => {
    const input = LoginSchema.parse(req.body);
    const result = await this.authService.login(input);
    res.status(200).json(result);
  };

  me = async (req: Request, res: Response): Promise<void> => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
    }
    const user = await this.authService.getCurrentUser(req.user.id);
    res.status(200).json({ user });
  };

  evalToken = async (req: Request, res: Response): Promise<void> => {
    const input = EvalTokenSchema.parse(req.body);
    const result = await this.authService.issueEvalToken(input);
    // Exact contract: { "token": "generated-jwt" }
    res.status(200).json({ token: result.token });
  };
}
