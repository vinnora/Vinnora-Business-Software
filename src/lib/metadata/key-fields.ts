/**
 * The fields a standard object's page starts with: what nearly every business fills in or reads. The
 * other fields are there for whoever needs them (Edit page on a record, or Object Manager → Page
 * layout). Required fields are on the page whether listed or not. Objects that are not listed are
 * small: their page has every field.
 */
const split = (s: string) => s.trim().split(/\s+/);
const address = (prefix: string) => ['Street', 'City', 'State', 'Pincode'].map((p) => prefix + p).join(' ');
const TOTALS = 'placeOfSupply subtotal totalTax cgst sgst igst shippingCharges grandTotal';
const SALE_TOTALS = TOTALS.replace('shippingCharges', 'shippingCharges freightTaxed freightTax');
const SHIPPING = `shippingSameAsBilling ${address('shipping')}`;

const KEYS: Record<string, string> = {
  // Shared and sales
  Customer: `customerType industry phone email website gstRegistration gstin pan creditDays creditLimit source ${address('billing')} ${SHIPPING} description`,
  Contact: 'salutation firstName lastName customer designation mobile email whatsappSameAsMobile whatsapp whatsappOptIn emailOptOut mailingCity mailingState description',
  Product: 'sku productType category unit hsnCode gstRate listPrice costPrice stockOnHand reorderLevel mainVendor barcode isActive description',
  Enquiry: 'salutation firstName lastName company designation mobile email whatsappSameAsMobile whatsapp whatsappOptIn status source rating score requirement expectedValue city state nextActionDate description',
  Deal: 'customer primaryContact stage probability amount closeDate dealType source nextStep nextActionDate lossReason description',
  Quotation: `customer contact subject deal status quoteDate validUntil paymentTerms deliveryTerms salesOrder ${SALE_TOTALS} ${address('billing')} termsAndConditions`,
  SalesOrder: `customer contact quotation status orderDate expectedDelivery customerPoNumber customerPoDate warehouse paymentStatus ${SALE_TOTALS} ${address('billing')} ${SHIPPING} notes`,
  Invoice: `customer salesOrder invoiceDate dueDate invoiceType status customerGstin reverseCharge irn eWayBillNo ${SALE_TOTALS} roundOff amountReceived tdsDeducted creditNotes balanceDue paymentStatus ${address('billing')} ${SHIPPING}`,
  Payment: 'customer invoice paymentDate amount mode reference tdsDeducted status notes',
  Agreement: 'customer agreementType status startDate termMonths endDate contractValue renewalReminderDays specialTerms',
  EmailTemplate: 'relatedObject sendOn sendTo subject body isActive',
  DeliveryMethod: 'carrier pricing fixedPrice ratePerKg ratePerUnit percentOfOrder freeAbove trackingUrl isActive',
  WebVisit: 'pageTitle pageUrl visitedAt referrer utmSource utmCampaign city country enquiry contact',

  // Service
  Ticket: 'subject customer contact status priority ticketType channel team installedProduct serviceContract firstResponseDue resolutionDue slaBreached resolvedAt satisfaction description resolution',
  JobCard: 'subject customer ticket installedProduct workType status priority chargeable serviceCharge partsCost siteAddress workDone',
  HelpdeskTeam: 'inboxEmail teamLead assignment slaPolicy useSla openTickets isActive description',
  ChatConversation: 'visitorName channel status mobile email customer contact enquiry ticket startedAt rating transcript',
  AppointmentType: 'durationMinutes location availability bufferMinutes bookWith minNoticeHours maxDaysAhead fee needsConfirmation videoCall reminderHours slug bookingUrl isActive instructions',
  Appointment: 'appointmentType bookedBy mobile email customer contact startAt endAt status assignedTo meetingLink feePaid notes',
  Project: 'customer salesOrder projectManager status startDate endDate billing budget budgetHours hourlyRate openTasks loggedHours progress description',
  ProjectTask: 'project assignedTo status stage priority startDate dueDate estimatedHours loggedHours isMilestone description',
  Timesheet: 'employee workDate project task hours billable hourlyRate billableValue status approver description',
  Shift: 'employee role startAt endAt plannedHours status location isOpen notes',
  LiveChatChannel: 'purpose buttonText greeting chatbot team chatCount isActive',

  // Finance
  LedgerAccount: 'code accountGroup accountType parentAccount openingBalance totalDebit totalCredit balance isActive description',
  JournalEntry: 'entryDate journal status reference financialYear totalDebit totalCredit difference isBalanced narration',
  JournalLine: 'journalEntry account debit credit customer vendor isPosted description',
  VendorBill: 'vendor vendorInvoiceNo billDate dueDate purchaseOrder expenseHead status taxableAmount gstAmount itcEligible reverseCharge tdsSection tdsRate tdsAmount billTotal netPayable balanceDue billCopy notes',
  ExpenseClaim: 'employee purpose status approver submittedOn approvedOn totalAmount toReimburse reimbursedOn paymentReference approverComments',
  Expense: 'employee claim expenseDate category amount gstAmount paidBy merchant billNumber billCopy description',
  SignRequest: 'documentType documentUrl customer vendor employee status sentOn expiresOn completedOn signerCount signedCount message',
  Signer: 'firstName lastName signRequest email mobile role signingOrder status signedAt',
  EsgRecord: 'pillar metric scope periodStart periodEnd quantity unit emissionFactor co2eTonnes site notes',
  Company: 'legalName gstin pan cin state fiscalYearStart parentCompany email isActive address',
  Tax: 'taxType scope computation rate fixedAmount priceIncluded treatment taxAccount isActive',
  Subscription: 'customer product status billingPeriod startDate nextInvoiceDate endDate quantity unitPrice gstRate recurringAmount autoIssue autoRenew invoiceCount notes',
  PaymentAcquirer: 'provider environment methods upiId payLink keyId keySecret webhookSecret isDefault isActive',
  OnlinePayment: 'invoice customer provider amount method status transactionId utr paidAt payment errorMessage',
  VendorPayment: 'vendor vendorBill paymentDate amount mode journal status reference chequeNo chequeDate notes',
  BankStatement: 'journal statementDate startingBalance endingBalance totalDeposits totalWithdrawals difference toReconcile status',
  BankStatementLine: 'statement txnDate description reference deposit withdrawal customer vendor invoice vendorBill account suggestion status',
  BankConnection: 'journal bankName channel status consentExpiry lastSync lastError',
  Asset: 'assetCode category acquisitionDate cost salvageValue method usefulLifeMonths wdvRate frequency status depreciationPosted bookValue vendor vendorBill disposalDate saleValue',
  DeferralSchedule: 'deferralType invoice vendorBill totalAmount startDate months recognisedAmount remainingAmount status',
  CapturedDocument: 'fileName status vendor vendorBill employee expense confidence readBy message',

  // Purchase, stock and manufacturing
  Vendor: `supplies contactPerson phone email gstRegistration gstin pan isMsme paymentTerms bankAccount ifsc rating openBills ${address('address')} notes`,
  PurchaseOrder: `vendor orderDate expectedDate deliverTo status paymentTerms ${TOTALS} terms`,
  Warehouse: `code warehouseType manager phone gstin ${address('address')} netUnits stockValue isActive`,
  StockMove: 'product warehouse moveType quantity unit unitCost moveDate status location lot toWarehouse reference purchaseOrder salesOrder workOrder value',
  BillOfMaterials: 'product batchQty bomType revision routing componentCount materialCost labourCost unitCost isActive notes',
  WorkOrder: 'product bom quantity warehouse status priority plannedStart plannedEnd actualEnd supervisor salesOrder producedQty rejectedQty componentStatus progress totalCost unitCost notes',
  Equipment: 'assetTag serialNumber category location responsible vendor purchaseDate warrantyUntil maintenanceEveryDays lastMaintenance nextMaintenance status openRequests maintenanceCost notes',
  MaintenanceRequest: 'equipment maintenanceType priority stage machineStopped requestDate scheduledDate technician durationHours cost description workDone',
  EngineeringChange: 'ecoNumber product bom changeType stage fromRevision toRevision requestedBy approver effectiveDate approvalStatus newBom reason description',
  QualityCheck: 'checkType product purchaseOrder workOrder lot checkDate inspector sampleSize defectsFound defectRate result measurements',
  QualityAlert: 'product qualityCheck vendor severity rootCause stage assignedTo dueDate description correctiveAction preventiveAction',
  StockLot: 'product lotType vendor vendorLot manufacturedOn receivedOn expiryDate onHand isExpired notes',
  StockPackage: 'packageType warehouse location salesOrder weightKg dimensions trackingNumber status contents',
  ReorderRule: 'product warehouse minQty maxQty replenishBy vendor leadDays trigger isActive',
  VendorPrice: 'vendor product price unit minQty leadDays validFrom validTo isActive',
  StockCount: 'warehouse location countDate countedBy status lineCount differenceValue notes',
  ReturnOrder: 'returnType customer salesOrder invoice vendor purchaseOrder warehouse reason route status requestDate receivedDate creditNote returnValue notes',
  PickBatch: 'warehouse pickingMethod deliveryMethod picker scheduledDate status orderCount notes',
  QualityPoint: 'product productCategory operation frequency frequencyN checkType testType sampleSize normMin normMax measureUnit inspector isActive instructions',
  RentalOrder: 'customer product quantity warehouse pickupDate returnDate returnedOn dailyRate deposit days rentalAmount status invoice notes',
  WorkCenter: 'code centerType capacity hoursPerDay efficiency costPerHour setupMinutes openOperations isBlocked blockedReason isActive notes',
  MfgOperation: 'workOrder workCenter sequence status qtyToDo qtyDone qtyRejected plannedStart plannedEnd plannedMinutes actualMinutes operator cost instructions',
  RepairOrder: 'customer product ticket underWarranty warehouse status technician receivedDate promisedDate repairedDate labourHours labourRate labourAmount partsAmount totalAmount invoice problem diagnosis workDone',

  // Marketing
  Campaign: 'campaignType status startDate endDate budget actualCost enquiryCount convertedCount costPerEnquiry conversionRate targetAudience description',
  SocialPost: 'campaign channels socialAccount postType status scheduledAt mediaUrl postUrl reach engagements clicks engagementRate content',
  EmailCampaign: 'campaign subject fromName replyTo audience mailingList recipientFilter scheduledAt status sentCount deliveredCount openedCount clickedCount bouncedCount openRate clickRate body',
  SmsCampaign: 'campaign senderId dltTemplateId category audience mailingList recipientFilter scheduledAt status sentCount deliveredCount deliveryRate message',
  WhatsappCampaign: 'campaign account template templateName templateCategory audience mailingList recipientFilter scheduledAt status sentCount deliveredCount readCount repliedCount readRate',
  MarketingJourney: 'campaign entryTrigger recipientFilter goal status stepCount enrolled completed converted conversionRate description',
  Survey: 'surveyType campaign channels status opensOn closesOn surveyUrl questionCount responseCount averageScore nps description',
  SurveyResponse: 'survey respondentName email mobile customer score segment submittedAt needsFollowUp answers',
  MailingContact: 'firstName lastName mailingList email mobile company city optedOut source',
  MailingTrace: 'channel status recipient emailCampaign smsCampaign whatsappCampaign sentAt deliveredAt openedAt clickedAt error',
  MarketingLink: 'targetUrl code campaign utmSource utmMedium utmCampaign clicks uniqueClicks lastClickAt',
  SocialStreamPost: 'stream account kind author publishedAt postUrl likes commentCount enquiry message replyText',
  WhatsappTemplate: 'account templateName language category headerType headerText headerMediaUrl body footer buttons variables status rejectedReason',

  // People
  Employee: `firstName lastName employeeCode user department designation manager employmentType workState status dateOfJoining dateOfBirth gender mobile workEmail pan aadhaar uan esicNumber bankAccount ifsc ctc licenceNumber licenceType licenceExpiry emergencyContact emergencyPhone ${address('address')}`,
  LeaveType: 'code daysPerYear isPaid carryForward maxCarryForward approval requestUnit requiresAllocation needsDocument isActive',
  LeaveRequest: 'employee leaveType fromDate toDate halfDay days status approver decidedOn reason approverComments',
  PayrollRun: 'periodStart periodEnd runType payDate status payslipCount totalGross totalDeductions totalNet totalPf totalTds totalCost notes',
  Payslip: 'payrollRun employee workingDays paidDays lopDays basic hra specialAllowance otherEarnings gross pfEmployee esiEmployee professionalTax tds otherDeductions totalDeductions reimbursements netPay pfEmployer esiEmployer companyCost status paidOn paymentReference checks',
  JobOpening: 'department location employmentType workMode openings experience salaryRange hiringManager status targetDate isPublished applicantCount hiredCount jobDescription',
  Applicant: 'firstName lastName jobOpening email mobile stage source currentCompany experienceYears currentCtc expectedCtc noticeDays resumeUrl interviewAt interviewer rating offeredCtc joiningDate refuseReason notes',
  Appraisal: 'employee reviewer reviewPeriod appraisalType status dueDate selfRating managerRating finalRating incrementPct goals achievements managerFeedback',
  SalaryStructure: 'structureType basicPct hraPct applyPf applyEsi applyPt applyTds overtimeRate ruleCount isActive',
  EmployeeContract: 'employee contractType startDate endDate status wage annualCtc salaryStructure workSchedule department designation noticeDays notes',
  LeaveAllocation: 'employee leaveType days validFrom validTo allocationType accrualPlan status approver reason',

  // Fleet
  Vehicle: 'vehicleType make model fuelType status driver route odometer registrationDate chassisNumber engineNumber capacity capacityUnit insuranceExpiry fitnessExpiry permitExpiry pucExpiry roadTaxExpiry documentStatus fastag kmRun mileage revenue runningCost profit notes',
  FleetTrip: 'vehicle tripDate driver conductor tripType route fromPlace toPlace customer loads openingOdometer closingOdometer kmRun revenue invoice notes',
  VehicleLog: 'vehicle logType logDate odometer litres ratePerLitre amount fullTank driver vendor billNumber description',
  ServiceSchedule: 'vehicle serviceType lastDoneDate lastDoneOdometer intervalKm intervalDays nextDueKm nextDueDate kmRemaining daysRemaining status workshop notes',
  VehicleTyre: 'vehicle position brand fittedOn fittedOdometer lifeKm cost removedOn kmRun kmLeft status',
  WorkshopJob: 'vehicle workshop status dateIn promisedDate dateOut odometer problem servicesDone partsTotal labourCharges finalBill billNumber vendorBill',
  FleetContract: 'vehicle contractType vendor startDate endDate recurringCost frequency status cardNumber notes',
};

export const KEY_FIELDS: Record<string, string[]> = Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, split(v)]));

/** The fields of an object its page starts with, in that order; required ones that are not listed come first. */
export function keyFields<F extends { apiName: string; required?: boolean }>(object: string, fields: F[]): F[] {
  const keys = KEY_FIELDS[object];
  if (!keys) return fields;
  const by = new Map(fields.map((f) => [f.apiName, f]));
  return [...fields.filter((f) => f.required && !keys.includes(f.apiName)), ...keys.map((k) => by.get(k)).filter((f): f is F => Boolean(f))];
}
