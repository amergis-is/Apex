import { render, screen } from '@testing-library/react';
import { NotifyDeliveries } from '../PlaybookStepDetailDrawer';

describe('NotifyDeliveries', () => {
  it('shows each recipient with the Teams result the step recorded', () => {
    render(
      <NotifyDeliveries
        output={{
          deliveries: [
            { recipientUserId: 'user-a', notificationId: 'n-a', teamsRequested: true, teamsResult: 'sent' },
            { recipientUserId: 'user-b', notificationId: 'n-b', teamsRequested: true, teamsResult: 'not_installed' },
            { recipientUserId: 'user-c', notificationId: 'n-c', teamsRequested: false },
          ],
        }}
      />,
    );

    expect(screen.getByTestId('playbook-step-delivery-0')).toHaveTextContent('user-a');
    expect(screen.getByTestId('playbook-step-delivery-0')).toHaveTextContent('Sent in Teams');
    expect(screen.getByTestId('playbook-step-delivery-1')).toHaveTextContent('no Apex bot for this person');
    expect(screen.getByTestId('playbook-step-delivery-2')).toHaveTextContent('In app only');
  });

  it('says the result is not recorded for a Teams delivery from an older run', () => {
    render(
      <NotifyDeliveries
        output={{ deliveries: [{ recipientUserId: 'user-a', notificationId: 'n-a', teamsRequested: true }] }}
      />,
    );

    expect(screen.getByTestId('playbook-step-delivery-0')).toHaveTextContent('Teams result not recorded');
    expect(screen.getByTestId('playbook-step-delivery-0')).not.toHaveTextContent('send failed');
  });

  it('renders nothing when the output has no delivery list', () => {
    const { container } = render(<NotifyDeliveries output={{ notificationId: 'n-1' }} />);

    expect(container).toBeEmptyDOMElement();
  });
});
