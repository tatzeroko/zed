import { LightningElement } from "lwc";
import count from "@salesforce/apex/Other.count";

export default class OtherThing extends LightningElement {
    connectedCallback() {
        count();
    }
}
