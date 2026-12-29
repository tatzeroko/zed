// @ts-check
import { LightningElement } from "lwc";
import greet from "@salesforce/apex/Greeter.greet";
import welcome from "@salesforce/label/c.Welcome";

export default class Hello extends LightningElement {
    label = welcome;
    rows = [];
    connectedCallback() {
        greet({ name: "LWC" });
    }
}
