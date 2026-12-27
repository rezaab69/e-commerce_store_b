// Who may make an account (P7.10.2). Everybody, unless another part of the platform says otherwise
// by registering here: the list of invited people is not identity's.
import { Injectable } from '@nestjs/common';

export type AdmissionRule = (email: string) => Promise<boolean>;

@Injectable()
export class SignUpAdmission {
  #rule: AdmissionRule = () => Promise.resolve(true);

  use(rule: AdmissionRule): void {
    this.#rule = rule;
  }

  admits(email: string): Promise<boolean> {
    return this.#rule(email);
  }
}
