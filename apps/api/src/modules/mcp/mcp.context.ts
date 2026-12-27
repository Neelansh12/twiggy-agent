import type { AppServices } from '../../app.js';

export interface McpExecutionContext {
  user: {
    id: string;
    email: string;
    kind: 'user' | 'eval';
  };
  services: Pick<
    AppServices,
    'restaurantsService' | 'menusService' | 'cartService' | 'checkoutService' | 'ordersService'
  >;
}
